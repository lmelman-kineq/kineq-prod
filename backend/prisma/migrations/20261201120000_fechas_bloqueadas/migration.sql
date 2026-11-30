-- CreateTable
CREATE TABLE `FechaBloqueada` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `consultorioId` INTEGER NOT NULL,
    `desde` VARCHAR(191) NOT NULL,
    `hasta` VARCHAR(191) NOT NULL,
    `motivo` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FechaBloqueada_consultorioId_desde_idx`(`consultorioId`, `desde`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `FechaBloqueada` ADD CONSTRAINT `FechaBloqueada_consultorioId_fkey` FOREIGN KEY (`consultorioId`) REFERENCES `Consultorio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

