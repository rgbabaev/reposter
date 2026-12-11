CREATE TABLE match_saved_images (
  match_id TEXT NOT NULL,
  external_item_id TEXT NOT NULL,
  variant TEXT NOT NULL CHECK(variant IN ('preview','full')),
  mime_type TEXT NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY(match_id,external_item_id,variant),
  FOREIGN KEY(match_id,external_item_id) REFERENCES match_image_refs(match_id,external_item_id) ON DELETE CASCADE
);
