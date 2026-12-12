-- NFD handles both precomposed and decomposed Vietnamese text. Đ does not decompose.
CREATE FUNCTION unipass_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN regexp_replace(normalize(translate(value, 'Đđ', 'Dd'), NFD) COLLATE "C", U&'[\0300-\036F]', '', 'g');

CREATE INDEX idx_tin_dangs_public_search_folded_trgm
  ON tin_dangs USING gin (
    unipass_search_text(COALESCE(tieu_de, '') || E'\n' || COALESCE(mo_ta, '') || E'\n' ||
      COALESCE(ma_mon_hoc, '') || E'\n' || COALESCE(ten_mon_hoc, '') || E'\n' || COALESCE(tac_gia, '')) public.gin_trgm_ops
  )
  WHERE trang_thai = 'CONG_KHAI';

CREATE INDEX idx_do_vats_ten_folded_trgm
  ON do_vats USING gin (unipass_search_text(ten) public.gin_trgm_ops);

DROP INDEX idx_tin_dangs_public_search_trgm;
DROP INDEX idx_do_vats_ten_trgm;
