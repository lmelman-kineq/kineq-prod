-- AlterTable
ALTER TABLE `Consultorio` ADD COLUMN `estadoCuenta` ENUM('CORTESIA', 'PRUEBA', 'ACTIVA', 'SUSPENDIDA') NOT NULL DEFAULT 'CORTESIA',
    ADD COLUMN `mpPreapprovalId` VARCHAR(191) NULL,
    ADD COLUMN `plan` ENUM('ESENCIAL', 'CONSULTORIO', 'INSTITUCIONAL') NULL,
    ADD COLUMN `pruebaHasta` DATETIME(3) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `Consultorio_mpPreapprovalId_key` ON `Consultorio`(`mpPreapprovalId`);

