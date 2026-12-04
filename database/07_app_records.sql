/* NOVADE_SWD - mark defects and cases created in SWD Quality (so a new Novade import keeps them). */
SET QUOTED_IDENTIFIER ON;
GO
UPDATE d SET extra_json = JSON_MODIFY(CASE WHEN ISJSON(d.extra_json) = 1 THEN d.extra_json ELSE '{}' END, '$.src', 'app')
  FROM nv.defects d
 WHERE ISNULL(CASE WHEN ISJSON(d.extra_json) = 1 THEN JSON_VALUE(d.extra_json, '$.src') END, '') <> 'app'
   AND EXISTS (SELECT 1 FROM nv.quality_logs l WHERE l.linked_table = 'novadetrack.defects' AND l.linked_id = d.id AND l.col = 'creation');
UPDATE c SET extra_json = JSON_MODIFY(CASE WHEN ISJSON(c.extra_json) = 1 THEN c.extra_json ELSE '{}' END, '$.src', 'app')
  FROM nv.cases c
 WHERE ISNULL(CASE WHEN ISJSON(c.extra_json) = 1 THEN JSON_VALUE(c.extra_json, '$.src') END, '') <> 'app'
   AND (EXISTS (SELECT 1 FROM nv.quality_logs l WHERE l.linked_table = 'novadetrack.cases' AND l.linked_id = c.id AND l.col = 'creation')
        OR EXISTS (SELECT 1 FROM nv.defects d WHERE d.case_id = c.id AND ISJSON(d.extra_json) = 1 AND JSON_VALUE(d.extra_json, '$.src') = 'app'));
GO
