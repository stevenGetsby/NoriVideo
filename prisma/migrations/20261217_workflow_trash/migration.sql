ALTER TABLE `batch_runs` ADD COLUMN `deletedAt` DATETIME(3) NULL,
  ADD INDEX `batch_runs_userId_deletedAt_updatedAt_idx` (`userId`, `deletedAt`, `updatedAt`);
