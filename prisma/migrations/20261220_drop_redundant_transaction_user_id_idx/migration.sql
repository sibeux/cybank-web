-- Migration: 20261220_drop_redundant_transaction_user_id_idx
-- Purpose: Drop the redundant single-column `cybank_transactions_user_id_idx` index.
--          It is already covered (leftmost prefix) by:
--            - `cybank_transactions_user_date_idx` (`user_id`, `transaction_date`)
--            - `cybank_transactions_user_type_date_idx` (`user_id`, `type`, `transaction_date`)
--            - `cybank_transactions_user_cat_date_idx` (`user_id`, `category_id`, `transaction_date`)
--
-- Compatible with MySQL 8+ and MariaDB.

DROP INDEX `cybank_transactions_user_id_idx` ON `cybank_transactions`;

-- Record this migration in history
INSERT INTO `cybank_migrations` (`migration_name`)
VALUES ('20261220_drop_redundant_transaction_user_id_idx')
ON DUPLICATE KEY UPDATE `applied_at` = VALUES(`applied_at`);
