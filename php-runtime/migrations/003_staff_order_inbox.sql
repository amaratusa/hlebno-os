-- Pilot staff read permissions. No accounts, passwords or sessions are seeded.
CREATE TABLE hc_staff (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  role ENUM('OWNER','CEO','MANAGER','CASHIER','ADMIN','ACCOUNTANT','FINANCE_MANAGER') NOT NULL,
  outlet_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK(role <> 'MANAGER' OR outlet_id IS NOT NULL),
  FOREIGN KEY(outlet_id) REFERENCES hc_outlet(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_staff_session (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  staff_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  INDEX hc_staff_session_expiry(expires_at),
  FOREIGN KEY(staff_id) REFERENCES hc_staff(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
