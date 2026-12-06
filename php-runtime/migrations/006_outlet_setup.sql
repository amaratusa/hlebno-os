-- Additive. Existing orders, offers and pickup switches are not modified.
CREATE TABLE hc_outlet_pickup_profile (
    outlet_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    address VARCHAR(240) NOT NULL,
    hours_label VARCHAR(160) NOT NULL,
    updated_by CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (outlet_id) REFERENCES hc_outlet(id),
    FOREIGN KEY (updated_by) REFERENCES hc_staff(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
