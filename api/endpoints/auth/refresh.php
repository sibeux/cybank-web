<?php
// api/endpoints/auth/refresh.php
// POST /auth/refresh - perbarui access token memakai refresh token dari body, header, atau cookie.
$input = getJsonInput();

// Cari refresh token dari input JSON (refresh_token atau refreshToken), Header Bearer, atau Cookie
$refreshToken = trim($input['refresh_token'] ?? ($input['refreshToken'] ?? ''));

if (!$refreshToken) {
    $headers = getRequestHeaders();
    $authHeader = $headers['Authorization'] ?? ($headers['authorization'] ?? '');
    if (!empty($authHeader) && preg_match('/Bearer\s+(.*)$/i', $authHeader, $matches)) {
        $refreshToken = trim($matches[1]);
    }
}

if (!$refreshToken && !empty($_COOKIE['cybank_refresh_token'])) {
    $refreshToken = trim($_COOKIE['cybank_refresh_token']);
}

if (!$refreshToken) {
    jsonResponse(['success' => false, 'message' => 'Refresh token wajib diisi.'], 400);
}

$ssoRefreshUrl = trim((string) (getenv('SSO_REFRESH_URL') ?: ''));
if ($ssoRefreshUrl === '') {
    $ssoLoginUrl = trim((string) (getenv('SSO_LOGIN_URL') ?: 'https://cybeat.sibeux.my.id/api/auth/login'));
    $ssoRefreshUrl = preg_replace('#/auth/login/?$#', '/auth/refresh', $ssoLoginUrl);
    if ($ssoRefreshUrl === $ssoLoginUrl) {
        $ssoRefreshUrl = 'https://cybeat.sibeux.my.id/api/auth/refresh';
    }
}

// Validasi allowlist host SSO agar request refresh tidak bisa diarahkan ke host tak dikenal
$allowedSsoHosts = ['cybeat.sibeux.my.id'];
$parsedSsoUrl = parse_url($ssoRefreshUrl);
$ssoScheme = strtolower((string) ($parsedSsoUrl['scheme'] ?? ''));
$ssoHost = strtolower((string) ($parsedSsoUrl['host'] ?? ''));
$ssoPort = $parsedSsoUrl['port'] ?? null;

if (
    !is_array($parsedSsoUrl) ||
    filter_var($ssoRefreshUrl, FILTER_VALIDATE_URL) === false ||
    $ssoScheme !== 'https' ||
    !in_array($ssoHost, $allowedSsoHosts, true) ||
    isset($parsedSsoUrl['user']) ||
    isset($parsedSsoUrl['pass']) ||
    ($ssoPort !== null && (int) $ssoPort !== 443)
) {
    error_log(sprintf('[Cybank Auth Refresh] Rejected disallowed SSO_REFRESH_URL: %s', $ssoRefreshUrl));
    jsonResponse([
        'success' => false,
        'message' => 'Konfigurasi layanan autentikasi SSO tidak valid.'
    ], 500);
}

// Panggil SSO Cybeat Refresh
$ch = curl_init($ssoRefreshUrl);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['refresh_token' => $refreshToken]));
curl_setopt($ch, CURLOPT_HTTPHEADER, [
    'Content-Type: application/json',
    'Authorization: Bearer ' . $refreshToken
]);
curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
curl_setopt($ch, CURLOPT_TIMEOUT, 15);
$ssoRaw = curl_exec($ch);
$curlErrNo = curl_errno($ch);
$curlError = curl_error($ch);
$httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($ssoRaw === false || $curlErrNo !== 0) {
    error_log(sprintf(
        '[Cybank Auth Refresh] cURL transport error (%d) calling %s: %s',
        $curlErrNo,
        $ssoRefreshUrl,
        $curlError !== '' ? $curlError : 'Unknown cURL error'
    ));
    jsonResponse([
        'success' => false,
        'message' => 'Gagal terhubung ke layanan autentikasi SSO.'
    ], 502);
}

$ssoData = json_decode($ssoRaw, true);
if (!is_array($ssoData)) {
    error_log(sprintf(
        '[Cybank Auth Refresh] Invalid JSON response from SSO (HTTP %d): %s',
        $httpCode,
        substr((string) $ssoRaw, 0, 200)
    ));
    jsonResponse([
        'success' => false,
        'message' => 'Respons layanan autentikasi SSO tidak valid.'
    ], 502);
}

if (($ssoData['status'] ?? '') !== 'success' || empty($ssoData['access_token']) || !is_string($ssoData['access_token'])) {
    $isMalformedSuccess = ($ssoData['status'] ?? '') === 'success';
    $statusCode = $isMalformedSuccess
        ? 502
        : (($httpCode >= 400 && $httpCode < 600) ? $httpCode : 401);

    if ($statusCode >= 500) {
        error_log(sprintf(
            '[Cybank Auth Refresh] SSO refresh upstream error (HTTP %d): %s',
            $httpCode,
            $ssoData['message'] ?? 'Unknown upstream error'
        ));
    }

    jsonResponse([
        'success' => false,
        'message' => $ssoData['message'] ?? 'Gagal memperbarui token. Sesi mungkin telah berakhir.'
    ], $statusCode);
}

$decodeJwtPayload = static function ($jwt) {
    if (!is_string($jwt) || $jwt === '') {
        return null;
    }
    $parts = explode('.', $jwt);
    if (count($parts) !== 3) {
        return null;
    }
    $decoded = json_decode(base64UrlDecode($parts[1]), true);
    return is_array($decoded) ? $decoded : null;
};

$now = time();
$newToken = $ssoData['access_token'];
$rotatedRefreshToken = (isset($ssoData['refresh_token']) && is_string($ssoData['refresh_token']))
    ? trim($ssoData['refresh_token'])
    : '';
$hasRotatedRefreshToken = ($rotatedRefreshToken !== '' && $rotatedRefreshToken !== $refreshToken);

$user = ['userId' => 0, 'email' => '', 'name' => 'User', 'role' => 'user'];
$accessPayload = $decodeJwtPayload($newToken);
if ($accessPayload) {
    $user['userId'] = intval($accessPayload['sub'] ?? 0);
    $userData = isset($accessPayload['data']) && is_array($accessPayload['data']) ? $accessPayload['data'] : [];
    $user['name'] = trim($userData['name'] ?? ($accessPayload['name'] ?? 'User'));
    $user['email'] = $userData['email'] ?? ($accessPayload['email'] ?? '');
    $user['role'] = $userData['role'] ?? ($accessPayload['role'] ?? 'user');
}

// Hitung expires cookie access token dari claim exp JWT (fallback aman 15 menit sesuai Cybeat SSO)
$defaultAccessTtl = 900;
$accessTokenExpires = $now + $defaultAccessTtl;
if ($accessPayload && isset($accessPayload['exp']) && is_numeric($accessPayload['exp']) && (int) $accessPayload['exp'] > $now) {
    $accessTokenExpires = (int) $accessPayload['exp'];
} elseif (isset($ssoData['expires_in']) && is_numeric($ssoData['expires_in']) && (int) $ssoData['expires_in'] > 0) {
    $accessTokenExpires = $now + (int) $ssoData['expires_in'];
}

// Update cookie
$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['SERVER_PORT'] ?? 80) == 443;
setcookie('cybank_token', $newToken, [
    'expires' => $accessTokenExpires,
    'path' => '/',
    'secure' => $isHttps,
    'httponly' => true,
    'samesite' => 'Lax'
]);

// Hanya rotate cookie cybank_refresh_token jika SSO benar-benar mengembalikan refresh_token baru;
// jangan fallback ke token lama agar TTL tidak diperpanjang tanpa rotasi.
if ($hasRotatedRefreshToken) {
    $refreshPayload = $decodeJwtPayload($rotatedRefreshToken);
    $defaultRefreshTtl = 86400; // 1 hari, selaras dengan Cybeat SSO
    $refreshTokenExpires = $now + $defaultRefreshTtl;
    if ($refreshPayload && isset($refreshPayload['exp']) && is_numeric($refreshPayload['exp']) && (int) $refreshPayload['exp'] > $now) {
        $refreshTokenExpires = (int) $refreshPayload['exp'];
    } elseif (isset($ssoData['refresh_expires_in']) && is_numeric($ssoData['refresh_expires_in']) && (int) $ssoData['refresh_expires_in'] > 0) {
        $refreshTokenExpires = $now + (int) $ssoData['refresh_expires_in'];
    }

    setcookie('cybank_refresh_token', $rotatedRefreshToken, [
        'expires' => $refreshTokenExpires,
        'path' => '/',
        'secure' => $isHttps,
        'httponly' => true,
        'samesite' => 'Lax'
    ]);
}

jsonResponse([
    'success' => true,
    'message' => 'Token berhasil diperbarui',
    'user' => $user,
    'access_token' => $newToken,
    'refresh_token' => $hasRotatedRefreshToken ? $rotatedRefreshToken : null
]);
