-- Verified public editors have no Google user ID. Keep their audit actor anonymous.
ALTER TABLE certificate_photos ALTER COLUMN uploaded_by DROP NOT NULL;
