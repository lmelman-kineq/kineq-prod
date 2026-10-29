-- AlterTable
ALTER TABLE `Paciente` ADD COLUMN `whatsappOptInAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `NotificacionWhatsapp` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `consultorioId` INTEGER NOT NULL,
    `turnoId` INTEGER NOT NULL,
    `tipo` ENUM('RESERVA', 'RECORDATORIO_24H', 'RECORDATORIO_2H', 'CANCELACION') NOT NULL,
    `turnoInicio` DATETIME(3) NOT NULL,
    `estado` ENUM('PENDIENTE', 'ENVIANDO', 'ACEPTADA', 'FALLIDA', 'INCIERTA', 'DESCARTADA') NOT NULL DEFAULT 'ENVIANDO',
    `intentos` INTEGER NOT NULL DEFAULT 0,
    `proximoIntentoAt` DATETIME(3) NULL,
    `reclamadaAt` DATETIME(3) NULL,
    `ultimoError` TEXT NULL,
    `wamid` VARCHAR(191) NULL,
    `aceptadaAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `NotificacionWhatsapp_consultorioId_estado_idx`(`consultorioId`, `estado`),
    INDEX `NotificacionWhatsapp_estado_proximoIntentoAt_idx`(`estado`, `proximoIntentoAt`),
    UNIQUE INDEX `NotificacionWhatsapp_turnoId_tipo_turnoInicio_key`(`turnoId`, `tipo`, `turnoInicio`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `NotificacionWhatsapp` ADD CONSTRAINT `NotificacionWhatsapp_consultorioId_fkey` FOREIGN KEY (`consultorioId`) REFERENCES `Consultorio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NotificacionWhatsapp` ADD CONSTRAINT `NotificacionWhatsapp_turnoId_fkey` FOREIGN KEY (`turnoId`) REFERENCES `Turno`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
