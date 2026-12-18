-- CreateTable
CREATE TABLE `product_notices` (
    `id` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `state` VARCHAR(16) NOT NULL DEFAULT 'draft',
    `title` VARCHAR(80) NOT NULL,
    `body` TEXT NOT NULL,
    `audience` JSON NOT NULL,
    `placements` JSON NOT NULL,
    `publishedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `product_notices_state_publishedAt_idx`(`state`, `publishedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
