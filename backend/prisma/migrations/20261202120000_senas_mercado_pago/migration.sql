-- AlterTable
ALTER TABLE `Consultorio` ADD COLUMN `senaActiva` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `senaMonto` INTEGER NULL;

-- AlterTable
ALTER TABLE `Turno` ADD COLUMN `mpPaymentId` VARCHAR(191) NULL,
    ADD COLUMN `reservaCodigo` VARCHAR(191) NULL,
    ADD COLUMN `senaEstado` ENUM('PENDIENTE', 'PAGADA', 'VENCIDA') NULL,
    ADD COLUMN `senaMonto` INTEGER NULL,
    ADD COLUMN `senaPagadaAt` DATETIME(3) NULL,
    ADD COLUMN `senaVenceAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `MercadoPagoCuenta` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `consultorioId` INTEGER NOT NULL,
    `mpUserId` VARCHAR(191) NOT NULL,
    `accessTokenEnc` TEXT NOT NULL,
    `refreshTokenEnc` TEXT NULL,
    `liveMode` BOOLEAN NOT NULL DEFAULT true,
    `expiraAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `MercadoPagoCuenta_consultorioId_key`(`consultorioId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `Turno_reservaCodigo_key` ON `Turno`(`reservaCodigo`);

-- AddForeignKey
ALTER TABLE `MercadoPagoCuenta` ADD CONSTRAINT `MercadoPagoCuenta_consultorioId_fkey` FOREIGN KEY (`consultorioId`) REFERENCES `Consultorio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

