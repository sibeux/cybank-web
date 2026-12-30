<?php
// api/lib/http.php
// Lapisan HTTP: header JSON + CORS, preflight OPTIONS, dan pembacaan header request.

// Daftar origin yang diizinkan untuk CORS (bisa ditambah lewat env CORS_ALLOWED_ORIGINS).
function getAllowedCorsOrigins() {
    $origins = [
        'https://sibeux.my.id',
        'https://www.sibeux.my.id',
        'https://cybeat.sibeux.my.id',
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://localhost:8000',
        'http://127.0.0.1:8000',
    ];

    $appUrl = trim((string) (getenv('NEXT_PUBLIC_APP_URL') ?: ''));
    if ($appUrl !== '') {
        $parsed = parse_url($appUrl);
        if (!empty($parsed['scheme']) && !empty($parsed['host'])) {
            $origins[] = $parsed['scheme'] . '://' . $parsed['host'] . (!empty($parsed['port']) ? ':' . $parsed['port'] : '');
        }
    }

    $extra = trim((string) (getenv('CORS_ALLOWED_ORIGINS') ?: ''));
    if ($extra !== '') {
        foreach (explode(',', $extra) as $item) {
            $item = rtrim(trim($item), '/');
            if ($item !== '') {
                $origins[] = $item;
            }
        }
    }

    $host = $_SERVER['HTTP_HOST'] ?? '';
    if ($host !== '') {
        $scheme = ((!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['SERVER_PORT'] ?? 80) == 443) ? 'https' : 'http';
        $origins[] = $scheme . '://' . $host;
    }

    return array_values(array_unique($origins));
}

// Kirim header standar untuk semua response API.
function sendApiHeaders() {
    header('Content-Type: application/json; charset=UTF-8');
    header('Vary: Origin');

    $origin = rtrim(trim((string) ($_SERVER['HTTP_ORIGIN'] ?? '')), '/');
    if ($origin !== '' && in_array($origin, getAllowedCorsOrigins(), true)) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Credentials: true');
    }

    header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With');
}

// Preflight CORS: balas 200 tanpa menjalankan endpoint.
function handlePreflightRequest() {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'OPTIONS') return;

    http_response_code(200);
    exit;
}

// Dapatkan header secara aman untuk semua web server
function getRequestHeaders() {
    if (function_exists('getallheaders')) {
        $headers = getallheaders();
        if ($headers !== false) return $headers;
    }
    $headers = [];
    foreach ($_SERVER as $name => $value) {
        if (substr($name, 0, 5) === 'HTTP_') {
            $key = str_replace(' ', '-', ucwords(strtolower(str_replace('_', ' ', substr($name, 5)))));
            $headers[$key] = $value;
        }
    }
    if (isset($_SERVER['PHP_AUTH_DIGEST'])) {
        $headers['Authorization'] = $_SERVER['PHP_AUTH_DIGEST'];
    } elseif (isset($_SERVER['PHP_AUTH_USER']) && isset($_SERVER['PHP_AUTH_PW'])) {
        $headers['Authorization'] = base64_encode($_SERVER['PHP_AUTH_USER'] . ':' . $_SERVER['PHP_AUTH_PW']);
    } elseif (isset($_SERVER['HTTP_AUTHORIZATION'])) {
        $headers['Authorization'] = $_SERVER['HTTP_AUTHORIZATION'];
    } elseif (isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $headers['Authorization'] = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
    return $headers;
}
