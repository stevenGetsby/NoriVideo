-- AlterTable
ALTER TABLE `platform_access_invite_codes` ADD COLUMN `legacyStudentNote` VARCHAR(120) NULL;

-- AlterTable
ALTER TABLE `platform_access_invite_redemptions` ADD COLUMN `batchId` INTEGER NULL,
    ADD COLUMN `studentNote` VARCHAR(120) NULL;

-- CreateTable
CREATE TABLE `invite_batches` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `codeId` VARCHAR(191) NOT NULL,
    `label` VARCHAR(120) NULL,
    `expiresAt` DATETIME(3) NULL,
    `trialDurationHours` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `invite_batches_codeId_id_idx`(`codeId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `platform_access_invite_redemptions_batchId_idx` ON `platform_access_invite_redemptions`(`batchId`);

-- AddForeignKey
ALTER TABLE `platform_access_invite_redemptions` ADD CONSTRAINT `platform_access_invite_redemptions_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `invite_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
