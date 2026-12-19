-- Migration: 20261219_add_transactions_composite_indexes
-- Purpose: Add composite indexes on `cybank_transactions` to speed up
--          Cashflow Charts & Analytics queries and chart-click transaction detail fetches.
--
-- Compatible with MySQL 8+ and MariaDB.

-- Ensure migration history table exists (EF Core style)
CREATE TABLE IF NOT EXISTS `cybank_migrations` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `migration_name` VARCHAR(255) NOT NULL,
  `checksum` VARCHAR(64) NULL,
  `applied_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `execution_time_ms` INTEGER NULL,
  UNIQUE INDEX `cybank_migrations_name_key`(`migration_name`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 1. Speeds up trend aggregation & date-range ledger queries ordered by transaction_date
--    (WHERE user_id = ? AND transaction_date BETWEEN ? AND ? ORDER BY transaction_date DESC)
CREATE INDEX `cybank_transactions_user_date_idx`
  ON `cybank_transactions` (`user_id`, `transaction_date`);

-- 2. Speeds up analytics category breakdown & Cashflow Trend click details (filtered by type)
--    (WHERE user_id = ? AND type = ? AND transaction_date BETWEEN ? AND ?)
CREATE INDEX `cybank_transactions_user_type_date_idx`
  ON `cybank_transactions` (`user_id`, `type`, `transaction_date`);

-- 3. Speeds up Doughnut / Category click details (including uncategorized: category_id IS NULL)
--    (WHERE user_id = ? AND category_id IN (...) AND transaction_date BETWEEN ? AND ?)
CREATE INDEX `cybank_transactions_user_cat_date_idx`
  ON `cybank_transactions` (`user_id`, `category_id`, `transaction_date`);

-- Record this migration in history
INSERT INTO `cybank_migrations` (`migration_name`)
VALUES ('20261219_add_transactions_composite_indexes')
ON DUPLICATE KEY UPDATE `applied_at` = VALUES(`applied_at`);
