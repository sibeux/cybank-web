<?php
// api/lib/transactions/balance.php
// Helper untuk menerapkan atau mengembalikan efek saldo transaksi (termasuk invested_amount akun INVESTMENT).

/**
 * Sesuaikan balance akun (dan invested_amount untuk akun INVESTMENT saat transfer).
 */
function adjustAccountBalance(PDO $pdo, int $accountId, float $delta, bool $syncInvestedAmount = false): void
{
    if ($delta == 0.0) {
        return;
    }

    if ($syncInvestedAmount) {
        if ($delta > 0) {
            $stmt = $pdo->prepare("
                UPDATE cybank_accounts
                SET balance = balance + ?,
                    invested_amount = CASE
                        WHEN UPPER(type) = 'INVESTMENT' THEN invested_amount + ?
                        ELSE invested_amount
                    END
                WHERE id = ?
            ");
            $stmt->execute([$delta, $delta, $accountId]);
        } else {
            $absDelta = abs($delta);
            $stmt = $pdo->prepare("
                UPDATE cybank_accounts
                SET balance = balance - ?,
                    invested_amount = CASE
                        WHEN UPPER(type) = 'INVESTMENT' THEN GREATEST(0, invested_amount - ?)
                        ELSE invested_amount
                    END
                WHERE id = ?
            ");
            $stmt->execute([$absDelta, $absDelta, $accountId]);
        }
        return;
    }

    $stmt = $pdo->prepare("UPDATE cybank_accounts SET balance = balance + ? WHERE id = ?");
    $stmt->execute([$delta, $accountId]);
}

/**
 * Terapkan ($direction = 1) atau kembalikan ($direction = -1) efek saldo suatu transaksi.
 */
function applyTransactionBalanceEffect(
    PDO $pdo,
    string $type,
    float $amount,
    int $accountId,
    ?int $transferToAccountId = null,
    int $direction = 1
): void {
    $sign = $direction >= 0 ? 1.0 : -1.0;
    $normalizedType = strtoupper(trim($type));

    if ($normalizedType === 'EXPENSE') {
        adjustAccountBalance($pdo, $accountId, -$amount * $sign);
    } elseif ($normalizedType === 'INCOME') {
        adjustAccountBalance($pdo, $accountId, $amount * $sign);
    } elseif ($normalizedType === 'TRANSFER') {
        // Transfer masuk/keluar akun INVESTMENT mengubah modal investasi (invested_amount)
        adjustAccountBalance($pdo, $accountId, -$amount * $sign, true);
        if ($transferToAccountId) {
            adjustAccountBalance($pdo, $transferToAccountId, $amount * $sign, true);
        }
    }
}
