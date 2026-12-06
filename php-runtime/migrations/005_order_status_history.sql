-- Apply only to the isolated QA database before upgrading the staff application.
-- No existing order, balance or inventory value is modified by this migration.
CREATE TABLE hc_order_status_event (
  event_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_number BIGINT NOT NULL,
  staff_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_state ENUM('NEW','ACCEPTED','READY','COMPLETED','CANCELLED') NOT NULL,
  to_state ENUM('NEW','ACCEPTED','READY','COMPLETED','CANCELLED') NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY hc_order_status_event_history (order_number, event_id),
  CONSTRAINT hc_order_status_event_order FOREIGN KEY (order_number) REFERENCES hc_order(number),
  CONSTRAINT hc_order_status_event_staff FOREIGN KEY (staff_id) REFERENCES hc_staff(id),
  CHECK (from_state <> to_state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
