<?php
// api/endpoints/categories/reorder.php
// POST|PUT|PATCH /categories/reorder - perbarui urutan tampil kategori milik user.
$pdo = getDbConnection();
$user = requireAuth();
$userId = $user['userId'];

if (!ensureCategorySortOrderColumn($pdo)) {
    jsonResponse(['success' => false, 'message' => 'Kolom sort_order belum tersedia di database'], 500);
}

$input = getJsonInput();
$orderedIds = $input['orderedIds'] ?? null;
$items = $input['items'] ?? null;

$updates = [];
if (is_array($orderedIds) && count($orderedIds) > 0) {
    foreach (array_values($orderedIds) as $index => $rawId) {
        $catId = intval($rawId);
        if ($catId > 0) {
            $updates[] = [$index, $catId];
        }
    }
} elseif (is_array($items) && count($items) > 0) {
    foreach ($items as $item) {
        $catId = intval($item['id'] ?? 0);
        if ($catId > 0) {
            $sortOrder = intval($item['sortOrder'] ?? ($item['sort_order'] ?? 0));
            $updates[] = [$sortOrder, $catId];
        }
    }
}

if (empty($updates)) {
    jsonResponse(['success' => false, 'message' => 'Daftar urutan kategori tidak valid'], 400);
}

$pdo->beginTransaction();
try {
    $stmt = $pdo->prepare("UPDATE cybank_categories SET sort_order = ?, updated_at = NOW() WHERE id = ? AND user_id = ?");
    foreach ($updates as [$sortOrder, $catId]) {
        $stmt->execute([$sortOrder, $catId, $userId]);
    }
    $pdo->commit();
    jsonResponse(['success' => true, 'message' => 'Urutan kategori berhasil diperbarui']);
} catch (Exception $e) {
    $pdo->rollBack();
    jsonResponse(['success' => false, 'message' => $e->getMessage()], 500);
}
