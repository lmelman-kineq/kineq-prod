-- AlterTable
ALTER TABLE `Consultorio` ADD COLUMN `anticipacionReservaMinutos` INTEGER NOT NULL DEFAULT 120,
    ADD COLUMN `duracionTurnoMinutos` INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN `intervaloTurnoMinutos` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `modalidadAtencion` ENUM('PRESENCIAL', 'VIRTUAL', 'COMBINADA') NOT NULL DEFAULT 'PRESENCIAL',
    ADD COLUMN `reservasOnlineActivas` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `ventanaReservaDias` INTEGER NOT NULL DEFAULT 30;

-- AlterTable
ALTER TABLE `Profesional` ADD COLUMN `aceptaReservasOnline` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `Turno` ADD COLUMN `modalidad` ENUM('PRESENCIAL', 'VIRTUAL', 'COMBINADA') NULL,
    ADD COLUMN `origen` ENUM('KINEQ', 'AUTORESERVA') NOT NULL DEFAULT 'KINEQ';

-- CreateTable
CREATE TABLE `DisponibilidadHoraria` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `consultorioId` INTEGER NOT NULL,
    `profesionalId` INTEGER NULL,
    `diaSemana` INTEGER NOT NULL,
    `desde` VARCHAR(191) NOT NULL,
    `hasta` VARCHAR(191) NOT NULL,

    INDEX `DisponibilidadHoraria_consultorioId_profesionalId_idx`(`consultorioId`, `profesionalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `DisponibilidadHoraria` ADD CONSTRAINT `DisponibilidadHoraria_consultorioId_fkey` FOREIGN KEY (`consultorioId`) REFERENCES `Consultorio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DisponibilidadHoraria` ADD CONSTRAINT `DisponibilidadHoraria_profesionalId_fkey` FOREIGN KEY (`profesionalId`) REFERENCES `Profesional`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

