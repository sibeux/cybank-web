import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { prisma } from "../src/lib/db";

function splitSqlStatements(sql: string): string[] {
  const withoutLineComments = sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  return withoutLineComments
    .split(";")
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
}

async function applyMigration() {
  console.log("Applying Cybank tables to MariaDB...");

  try {
    // 1. Create cybank_accounts
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS \`cybank_accounts\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`user_id\` INTEGER NOT NULL,
        \`name\` VARCHAR(100) NOT NULL,
        \`type\` VARCHAR(50) NOT NULL DEFAULT 'CASH',
        \`currency\` VARCHAR(10) NOT NULL DEFAULT 'IDR',
        \`balance\` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
        \`invested_amount\` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX \`cybank_accounts_user_id_idx\`(\`user_id\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log("✓ cybank_accounts table verified/created.");

    const investedAmountColumns = await prisma.$queryRawUnsafe<any[]>(`
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cybank_accounts'
        AND COLUMN_NAME = 'invested_amount';
    `);
    if (investedAmountColumns.length === 0) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_accounts\`
        ADD COLUMN \`invested_amount\` DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER \`balance\`;
      `);
      await prisma.$executeRawUnsafe(`
        UPDATE \`cybank_accounts\` SET \`invested_amount\` = \`balance\`
        WHERE UPPER(\`type\`) = 'INVESTMENT';
      `);
      console.log("Added invested_amount and initialized existing investment accounts.");
    }

    // 2. Create cybank_categories (dengan hierarki self-referencing: parent_id)
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS \`cybank_categories\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`user_id\` INTEGER NOT NULL,
        \`parent_id\` INTEGER NULL,
        \`name\` VARCHAR(100) NOT NULL,
        \`type\` VARCHAR(20) NOT NULL DEFAULT 'EXPENSE',
        \`icon\` VARCHAR(50) NULL,
        \`color\` VARCHAR(20) NULL,
        \`envelope_id\` VARCHAR(50) NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX \`cybank_categories_user_id_idx\`(\`user_id\`),
        INDEX \`cybank_categories_parent_id_idx\`(\`parent_id\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log("✓ cybank_categories table verified/created.");

    // 2b. Pastikan kolom parent_id ada pada tabel lama (upgrade in-place)
    const parentColumns = await prisma.$queryRawUnsafe<any[]>(`
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cybank_categories'
        AND COLUMN_NAME = 'parent_id';
    `);
    if (parentColumns.length === 0) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_categories\` ADD COLUMN \`parent_id\` INTEGER NULL AFTER \`user_id\`;
      `);
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_categories\` ADD INDEX \`cybank_categories_parent_id_idx\`(\`parent_id\`);
      `);
      console.log("✓ Added column: cybank_categories.parent_id (category grouping)");
    }

    // 2b-2. Pastikan kolom sort_order ada pada tabel lama (custom category ordering)
    const sortOrderColumns = await prisma.$queryRawUnsafe<any[]>(`
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cybank_categories'
        AND COLUMN_NAME = 'sort_order';
    `);
    if (sortOrderColumns.length === 0) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_categories\` ADD COLUMN \`sort_order\` INTEGER NOT NULL DEFAULT 0 AFTER \`parent_id\`;
      `);
      console.log("✓ Added column: cybank_categories.sort_order (category ordering)");
    }

    // 2c. Foreign key self-referencing untuk grouping kategori
    const categoryFks = await prisma.$queryRawUnsafe<any[]>(`
      SELECT CONSTRAINT_NAME
      FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cybank_categories'
        AND CONSTRAINT_TYPE = 'FOREIGN KEY';
    `);
    const categoryFkNames = categoryFks.map((f: any) => f.CONSTRAINT_NAME);

    if (!categoryFkNames.includes("cybank_categories_parent_id_fkey")) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_categories\`
        ADD CONSTRAINT \`cybank_categories_parent_id_fkey\`
        FOREIGN KEY (\`parent_id\`) REFERENCES \`cybank_categories\`(\`id\`)
        ON DELETE SET NULL ON UPDATE CASCADE;
      `);
      console.log("✓ Added foreign key: parent_id -> cybank_categories(id)");
    }

    // 3. Create cybank_transactions
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS \`cybank_transactions\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`user_id\` INTEGER NOT NULL,
        \`account_id\` INTEGER NOT NULL,
        \`category_id\` INTEGER NULL,
        \`transfer_to_account_id\` INTEGER NULL,
        \`amount\` DECIMAL(15, 2) NOT NULL,
        \`type\` VARCHAR(20) NOT NULL,
        \`payment_type\` VARCHAR(50) NULL DEFAULT 'CASH',
        \`note\` TEXT NULL,
        \`payee\` VARCHAR(150) NULL,
        \`labels\` VARCHAR(255) NULL,
        \`transaction_date\` DATETIME(3) NOT NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX \`cybank_transactions_user_id_idx\`(\`user_id\`),
        INDEX \`cybank_transactions_account_id_idx\`(\`account_id\`),
        INDEX \`cybank_transactions_category_id_idx\`(\`category_id\`),
        INDEX \`cybank_transactions_transaction_date_idx\`(\`transaction_date\`),
        INDEX \`cybank_transactions_user_date_idx\`(\`user_id\`, \`transaction_date\`),
        INDEX \`cybank_transactions_user_type_date_idx\`(\`user_id\`, \`type\`, \`transaction_date\`),
        INDEX \`cybank_transactions_user_cat_date_idx\`(\`user_id\`, \`category_id\`, \`transaction_date\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log("✓ cybank_transactions table verified/created.");

    // Check existing foreign keys
    const fks = await prisma.$queryRawUnsafe<any[]>(`
      SELECT CONSTRAINT_NAME 
      FROM information_schema.TABLE_CONSTRAINTS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'cybank_transactions' 
        AND CONSTRAINT_TYPE = 'FOREIGN KEY';
    `);
    const fkNames = fks.map((f: any) => f.CONSTRAINT_NAME);

    if (!fkNames.includes("cybank_transactions_account_id_fkey")) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_transactions\` 
        ADD CONSTRAINT \`cybank_transactions_account_id_fkey\` 
        FOREIGN KEY (\`account_id\`) REFERENCES \`cybank_accounts\`(\`id\`) 
        ON DELETE CASCADE ON UPDATE CASCADE;
      `);
      console.log("✓ Added foreign key: account_id -> cybank_accounts(id)");
    }

    if (!fkNames.includes("cybank_transactions_transfer_to_account_id_fkey")) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_transactions\` 
        ADD CONSTRAINT \`cybank_transactions_transfer_to_account_id_fkey\` 
        FOREIGN KEY (\`transfer_to_account_id\`) REFERENCES \`cybank_accounts\`(\`id\`) 
        ON DELETE SET NULL ON UPDATE CASCADE;
      `);
      console.log("✓ Added foreign key: transfer_to_account_id -> cybank_accounts(id)");
    }

    if (!fkNames.includes("cybank_transactions_category_id_fkey")) {
      await prisma.$executeRawUnsafe(`
        ALTER TABLE \`cybank_transactions\` 
        ADD CONSTRAINT \`cybank_transactions_category_id_fkey\` 
        FOREIGN KEY (\`category_id\`) REFERENCES \`cybank_categories\`(\`id\`) 
        ON DELETE SET NULL ON UPDATE CASCADE;
      `);
      console.log("✓ Added foreign key: category_id -> cybank_categories(id)");
    }

    // 4. Ensure cybank_migrations history table exists (EF Core style)
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS \`cybank_migrations\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`migration_name\` VARCHAR(255) NOT NULL,
        \`checksum\` VARCHAR(64) NULL,
        \`applied_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`execution_time_ms\` INTEGER NULL,
        UNIQUE INDEX \`cybank_migrations_name_key\`(\`migration_name\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log("✓ cybank_migrations history table verified/created.");

    // 5. Run pending SQL migrations from prisma/migrations/*/migration.sql
    const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
    if (fs.existsSync(migrationsDir)) {
      const appliedRows = await prisma.$queryRawUnsafe<
        Array<{ migration_name: string; checksum: string }>
      >(`SELECT migration_name, checksum FROM \`cybank_migrations\`;`);
      const appliedMap = new Map(appliedRows.map((r) => [r.migration_name, r.checksum]));

      const migrationFolders = fs
        .readdirSync(migrationsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

      for (const name of migrationFolders) {
        const sqlPath = path.join(migrationsDir, name, "migration.sql");
        if (!fs.existsSync(sqlPath)) continue;

        const sqlContent = fs.readFileSync(sqlPath, "utf8");
        const checksum = crypto.createHash("sha256").update(sqlContent).digest("hex");

        if (appliedMap.has(name)) {
          const prevChecksum = appliedMap.get(name);
          if (prevChecksum !== checksum) {
            console.warn(`⚠ Migration already applied but checksum differs: ${name}`);
          } else {
            console.log(`↷ Skipped (already applied): ${name}`);
          }
          continue;
        }

        const statements = splitSqlStatements(sqlContent);
        const start = Date.now();
        for (const stmt of statements) {
          try {
            await prisma.$executeRawUnsafe(stmt);
          } catch (stmtErr: any) {
            const msg = String(stmtErr?.message || "");
            // 1061: Duplicate key name (e.g. index already created on fresh DB or manually)
            if (msg.includes("Duplicate key name") || msg.includes("1061")) {
              console.log(`  ↳ Already exists, skipping statement in ${name}`);
              continue;
            }
            throw stmtErr;
          }
        }
        const elapsedMs = Date.now() - start;

        await prisma.$executeRawUnsafe(
          `INSERT INTO \`cybank_migrations\` (\`migration_name\`, \`checksum\`, \`execution_time_ms\`)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE \`checksum\` = VALUES(\`checksum\`);`,
          name,
          checksum,
          elapsedMs
        );
        console.log(`✓ Applied migration: ${name} (${elapsedMs}ms)`);
      }
    }

    console.log("🎉 All Cybank tables safely created in MariaDB!");
  } catch (err) {
    console.error("Migration error:", err);
  } finally {
    await prisma.$disconnect();
  }
}

applyMigration();
