-- One-time first-owner setup. No owner, password or enrollment secret is seeded.
CREATE TABLE hc_owner_enrollment (
    slot TINYINT UNSIGNED NOT NULL PRIMARY KEY CHECK (slot=1),
    owner_email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    invite_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    email_binding_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    expires_unix BIGINT UNSIGNED NOT NULL,
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    seed_cipher VARBINARY(128) NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    owner_staff_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    completed_at DATETIME(6) NULL,
    FOREIGN KEY (owner_staff_id) REFERENCES hc_staff(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
