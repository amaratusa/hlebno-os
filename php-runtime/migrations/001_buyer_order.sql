-- First PHP/MySQL pilot migration. Run only on an empty, dedicated database.
-- No seed rows, real customers, users, passwords, or implicit fixture setup.
CREATE TABLE hc_buyer (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  display_name VARCHAR(100) NULL,
  card_number CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_buyer_contact (
  kind ENUM('email','phone') NOT NULL,
  canonical VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  buyer_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  verified_at DATETIME(6) NOT NULL,
  PRIMARY KEY (kind, canonical),
  KEY hc_contact_buyer (buyer_id),
  CONSTRAINT hc_contact_customer FOREIGN KEY (buyer_id) REFERENCES hc_buyer (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_outlet (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  accepts_pickup BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_offer (
  outlet_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(180) NOT NULL,
  price_kop INT NOT NULL CHECK (price_kop BETWEEN 1 AND 100000000),
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY(outlet_id, product_id),
  CONSTRAINT hc_offer_outlet FOREIGN KEY (outlet_id) REFERENCES hc_outlet (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_order (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  number BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  buyer_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outlet_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recipient_name VARCHAR(100) NOT NULL,
  recipient_phone VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  total_kop BIGINT NOT NULL CHECK (total_kop >= 0),
  status ENUM('NEW','ACCEPTED','READY','COMPLETED','CANCELLED') NOT NULL DEFAULT 'NEW',
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY hc_order_replay (buyer_id, request_key),
  KEY hc_order_outlet (outlet_id, created_at, number),
  CONSTRAINT hc_order_buyer FOREIGN KEY (buyer_id) REFERENCES hc_buyer (id),
  CONSTRAINT hc_order_point FOREIGN KEY (outlet_id) REFERENCES hc_outlet (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hc_order_line (
  order_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_name VARCHAR(180) NOT NULL,
  qty SMALLINT NOT NULL CHECK (qty BETWEEN 1 AND 100),
  unit_kop INT NOT NULL CHECK (unit_kop BETWEEN 1 AND 100000000),
  PRIMARY KEY(order_id, product_id),
  CONSTRAINT hc_line_order FOREIGN KEY (order_id) REFERENCES hc_order (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
