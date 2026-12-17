-- Existing installations can already have this table from the package rollout.
CREATE TABLE IF NOT EXISTS `workflow_skill_packages` (
  `id` VARCHAR(191) NOT NULL,
  `skillId` VARCHAR(191) NOT NULL,
  `dirName` VARCHAR(128) NOT NULL,
  `files` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `workflow_skill_packages_skillId_key` (`skillId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
