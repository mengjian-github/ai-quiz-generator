-- Contact messages carry the page the visitor wrote from and the message as
-- payload JSON, so the owner's inbox reader finds them by contract.
ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT;
ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT;
