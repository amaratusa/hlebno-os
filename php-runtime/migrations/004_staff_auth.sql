-- Detached staff authentication pilot. No users, passwords or TOTP secrets seeded.
CREATE TABLE hc_staff_credential (
  staff_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mfa_ciphertext VARBINARY(128) NOT NULL,
  last_totp_step BIGINT UNSIGNED NULL,
  FOREIGN KEY(staff_id) REFERENCES hc_staff(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_staff_rate (
  scope_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  window_start INT UNSIGNED NOT NULL,
  hits SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY(scope_key,window_start),
  KEY hc_staff_rate_cleanup(window_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
