-- 거래처종류를 보령 거래처수정 창의 목록과 같게 (예전 값 '치과'도 남겨둠)
alter table clients drop constraint if exists clients_kind_check;
alter table clients add constraint clients_kind_check
  check (kind in ('제약회사','도매상','약국','종합병원','의원','보건소','의료기,시약','기타','병원','현매',
                  '상급종합병원','요양병원','치과병원','치과의원','조산원','보건지소','보건진료소','한방병원',
                  '한의원','편의점','보건의료원','모자보건센타','정신요양병원','치과'));
