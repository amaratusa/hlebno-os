-- Run after 001 on the dedicated test MySQL database, never on the old site DB.
CREATE TABLE hc_email_otp (
  email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  code_mac CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  consent_version VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  consumed_at DATETIME(6) NULL,
  INDEX hc_otp_cleanup (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_auth_rate (
  scope_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  window_start INT UNSIGNED NOT NULL,
  hits SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (scope_key, window_start),
  INDEX hc_rate_cleanup(window_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_buyer_consent (
  buyer_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policy_version VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  accepted_at DATETIME(6) NOT NULL,
  PRIMARY KEY(buyer_id, policy_version),
  FOREIGN KEY(buyer_id) REFERENCES hc_buyer(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_buyer_session (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  buyer_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  INDEX hc_session_cleanup(expires_at),
  FOREIGN KEY(buyer_id) REFERENCES hc_buyer(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
