-- Freemium: estado de cuenta GRATIS (no vence). Solo agrega un valor al enum.
ALTER TABLE `Consultorio` MODIFY `estadoCuenta` ENUM('CORTESIA', 'PRUEBA', 'ACTIVA', 'SUSPENDIDA', 'GRATIS') NOT NULL DEFAULT 'CORTESIA';
