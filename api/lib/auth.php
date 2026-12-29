<?php
// api/lib/auth.php
// Ekstraksi dan verifikasi JWT dari header Bearer atau cookie.

// Base64URL decoder
function base64UrlDecode($input) {
    $remainder = strlen($input) % 4;
    if ($remainder) {
        $padlen = 4 - $remainder;
        $input .= str_repeat('=', $padlen);
    }
    return base64_decode(strtr($input, '-_', '+/'));
}

// Dapatkan token dari Header Bearer atau Cookie
function getAuthToken() {
    $headers = getRequestHeaders();
    $authHeader = $headers['Authorization'] ?? ($headers['authorization'] ?? '');

    if (!empty($authHeader) && preg_match('/Bearer\s+(.*)$/i', $authHeader, $matches)) {
        return trim($matches[1]);
    }

    if (isset($_COOKIE['cybank_token']) && !empty($_COOKIE['cybank_token'])) {
        return trim($_COOKIE['cybank_token']);
    }

    return null;
}

// Ambil secret JWT dari environment. Fail-closed jika kosong.
function getJwtSecret() {
    $secret = getenv('JWT_SECRET');
    if ($secret === false || trim($secret) === '') {
        $secret = getenv('JWT_AUTH_SECRET');
    }
    if ($secret === false || trim($secret) === '') {
        $secret = $_ENV['JWT_SECRET'] ?? ($_ENV['JWT_AUTH_SECRET'] ?? '');
    }
    $secret = trim((string) $secret);
    return $secret !== '' ? $secret : null;
}

// Verifikasi signature HS256 dan klaim waktu JWT.
function verifyJwtToken($token) {
    $secret = getJwtSecret();
    if (!$secret) {
        return null;
    }

    $parts = explode('.', $token);
    if (count($parts) !== 3) {
        return null;
    }

    [$headerB64, $payloadB64, $signatureB64] = $parts;
    $header = json_decode(base64UrlDecode($headerB64), true);
    if (!is_array($header) || ($header['alg'] ?? '') !== 'HS256') {
        return null;
    }

    $signature = base64UrlDecode($signatureB64);
    if ($signature === false || $signature === '') {
        return null;
    }

    $expectedSignature = hash_hmac('sha256', $headerB64 . '.' . $payloadB64, $secret, true);
    if (!hash_equals($expectedSignature, $signature)) {
        return null;
    }

    $payload = json_decode(base64UrlDecode($payloadB64), true);
    if (!is_array($payload)) {
        return null;
    }

    $now = time();
    if (!isset($payload['exp']) || !is_numeric($payload['exp']) || (int) $payload['exp'] < $now) {
        return null;
    }

    if (isset($payload['nbf']) && is_numeric($payload['nbf']) && (int) $payload['nbf'] > $now) {
        return null;
    }

    return $payload;
}

// Verifikasi dan ekstrak data User dari JWT
function getAuthUser() {
    $token = getAuthToken();
    if (!$token) {
        return null;
    }

    $payload = verifyJwtToken($token);
    if (!$payload) {
        return null;
    }

    $sub = isset($payload['sub']) ? intval($payload['sub']) : null;
    if (!$sub) {
        return null;
    }

    $data = isset($payload['data']) && is_array($payload['data']) ? $payload['data'] : [];

    return [
        'userId' => $sub,
        'email' => isset($data['email']) ? $data['email'] : (isset($payload['email']) ? $payload['email'] : ''),
        'name' => isset($data['name']) ? trim($data['name']) : (isset($payload['name']) ? trim($payload['name']) : 'User'),
        'role' => isset($data['role']) ? $data['role'] : 'user',
    ];
}

// Wajib Auth Middleware
function requireAuth() {
    $user = getAuthUser();
    if (!$user) {
        jsonResponse([
            'success' => false,
            'message' => 'Unauthorized'
        ], 401);
    }
    return $user;
}
