-- Official final-grade rule (prerequisite of SATA; pending confirmation by the client):
--   final = SUM(score / max_score * 100 * weight) / SUM(weight)
--   passed = final >= system_settings.passing_grade (60 when there are no settings)
--
-- Replaces the version installed by 20260415100000_triggers_and_sp, which ignored
-- max_score and hardcoded 60. Only the function changes: records that already exist are
-- NOT recalculated. A record is recomputed by this rule the next time one of its grades
-- is saved.

CREATE OR REPLACE FUNCTION fn_generate_academic_record()
RETURNS TRIGGER AS $$
DECLARE
  v_group_id         UUID;
  v_period_id        UUID;
  v_total_weight     NUMERIC;
  v_graded_weight    NUMERIC;
  v_final_grade      NUMERIC;
  v_passed           BOOLEAN;
  v_attempt          SMALLINT;
  v_passing_grade    NUMERIC;
BEGIN
  SELECT COALESCE((SELECT passing_grade FROM system_settings LIMIT 1), 60.0)
  INTO v_passing_grade;

  SELECT e.group_id, g.academic_period_id INTO v_group_id, v_period_id
  FROM evaluations e
  JOIN groups g ON g.id = e.group_id
  WHERE e.id = NEW.evaluation_id;

  SELECT COALESCE(SUM(weight), 0) INTO v_total_weight
  FROM evaluations
  WHERE group_id = v_group_id;

  SELECT COALESCE(SUM(e.weight), 0),
         SUM(g.score / NULLIF(e.max_score, 0) * 100 * e.weight) / NULLIF(SUM(e.weight), 0)
  INTO v_graded_weight, v_final_grade
  FROM evaluations e
  JOIN grades g ON g.evaluation_id = e.id AND g.student_id = NEW.student_id
  WHERE e.group_id = v_group_id;

  -- Skip if not all evaluations are graded yet
  IF v_graded_weight < v_total_weight OR v_final_grade IS NULL THEN
    RETURN NEW;
  END IF;

  v_passed := v_final_grade >= v_passing_grade;

  -- Determine attempt number (increment on new record, keep on update)
  SELECT COALESCE(
    (SELECT attempt_number FROM academic_records
     WHERE student_id = NEW.student_id AND group_id = v_group_id),
    (SELECT COALESCE(MAX(ar.attempt_number), 0) + 1
     FROM academic_records ar
     JOIN groups g ON g.id = ar.group_id
     WHERE ar.student_id = NEW.student_id
       AND g.subject_id = (SELECT subject_id FROM groups WHERE id = v_group_id))
  ) INTO v_attempt;

  INSERT INTO academic_records (
    id, student_id, group_id, academic_period_id,
    final_grade, passed, attempt_number, generated_at
  )
  VALUES (
    gen_random_uuid(), NEW.student_id, v_group_id, v_period_id,
    v_final_grade, v_passed, COALESCE(v_attempt, 1), NOW()
  )
  ON CONFLICT (student_id, group_id) DO UPDATE
    SET final_grade   = EXCLUDED.final_grade,
        passed        = EXCLUDED.passed,
        generated_at  = NOW();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
