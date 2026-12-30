<?php
// api/endpoints/transactions/delete.php
// DELETE /transactions?id= - hapus transaksi dan kembalikan efek saldonya.
$pdo = getDbConnection();
$user = requireAuth();
$userId = $user['userId'];

$id = intval($_GET['id'] ?? 0);
if (!$id) jsonResponse(['success' => false, 'message' => 'Transaction ID is required'], 400);

$stmt = $pdo->prepare("SELECT * FROM cybank_transactions WHERE id = ? AND user_id = ?");
$stmt->execute([$id, $userId]);
$tx = $stmt->fetch();

if (!$tx) jsonResponse(['success' => false, 'message' => 'Transaction not found'], 404);

$pdo->beginTransaction();
try {
    $amount = floatval($tx['amount']);
    $transferToAccountId = !empty($tx['transfer_to_account_id']) ? intval($tx['transfer_to_account_id']) : null;
    applyTransactionBalanceEffect($pdo, $tx['type'], $amount, intval($tx['account_id']), $transferToAccountId, -1, $userId);

    $stmt = $pdo->prepare("DELETE FROM cybank_transactions WHERE id = ? AND user_id = ?");
    $stmt->execute([$id, $userId]);

    $pdo->commit();
    jsonResponse(['success' => true, 'message' => 'Transaksi berhasil dihapus']);
} catch (Exception $e) {
    $pdo->rollBack();
    jsonResponse(['success' => false, 'message' => $e->getMessage()], 500);
}
