<?php
// api/lib/bootstrap.php
// Titik muat tunggal seluruh modul API. Dipanggil sekali oleh config.php.

require_once __DIR__ . '/http.php';
require_once __DIR__ . '/env.php';
require_once __DIR__ . '/response.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/categories/hierarchy.php';
require_once __DIR__ . '/categories/color.php';
require_once __DIR__ . '/categories/format.php';
require_once __DIR__ . '/transactions/balance.php';

// Urutan pemanggilan penting: env dulu agar konfigurasi (mis. CORS) terbaca,
// lalu header + preflight, baru modul lain memakai keduanya.
// API stores transaction_date in MySQL DATETIME, so keep its timezone consistent
// across local and production runtimes when parsing and serializing timestamps.
date_default_timezone_set('Asia/Jakarta');
loadEnv();
sendApiHeaders();
handlePreflightRequest();
