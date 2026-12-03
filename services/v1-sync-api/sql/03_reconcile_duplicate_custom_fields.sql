-- =============================================================================
-- ClinicEZ v1 -> v2 Custom Fields Reconciliation & Deduplication Script
-- Issue #317: Reconciles duplicate registration custom fields (e.g.
-- `degree_program` alongside `program`), normalizes v1 college acronyms
-- (`CEA`, `CITC`, `CSM`, `COT`, `CSTE`, `COM`) to canonical v2 names, merges
-- patient JSONB values without data loss, and aligns `program` conditional
-- dropdown mappings.
--
-- Safe & Idempotent: Can be executed multiple times against any Clinic DB.
-- Optional clinic filter: set `app.target_clinic_id` before running, e.g.:
--   SET LOCAL app.target_clinic_id = '<clinic-uuid>';
-- Leave unset (or empty) to remediate all clinics in the target database.
-- =============================================================================

BEGIN;

DO $$
DECLARE
    v_actor              CONSTANT TEXT := 'System:V1SyncRemediation';
    v_target_clinic_text TEXT := NULLIF(trim(COALESCE(current_setting('app.target_clinic_id', true), '')), '');
    v_target_clinic_id   UUID := CASE WHEN v_target_clinic_text IS NOT NULL THEN v_target_clinic_text::uuid ELSE NULL END;

    v_alias_pairs CONSTANT JSONB := '{
        "degree_program": "program",
        "academic_program": "program",
        "degree_academic_program": "program",
        "college_faculty": "college",
        "college_name": "college",
        "student_number": "student_id",
        "student_id_lrn": "student_id",
        "employee_number": "employee_id",
        "department_office": "department",
        "campus": "campus_location",
        "primary_zip_code": "secondary_postal_code"
    }'::jsonb;

    v_college_map CONSTANT JSONB := '{
        "CEA": "College of Engineering and Architecture",
        "C.E.A.": "College of Engineering and Architecture",
        "COLLEGE OF ENGINEERING & ARCHITECTURE": "College of Engineering and Architecture",
        "COLLEGE OF ENGINEERING AND ARCHITECTURE": "College of Engineering and Architecture",
        "CITC": "College of Information Technology and Computing",
        "C.I.T.C.": "College of Information Technology and Computing",
        "COLLEGE OF INFORMATION TECHNOLOGY & COMPUTING": "College of Information Technology and Computing",
        "COLLEGE OF INFORMATION TECHNOLOGY AND COMPUTING": "College of Information Technology and Computing",
        "CSM": "College of Science and Mathematics",
        "C.S.M.": "College of Science and Mathematics",
        "COLLEGE OF SCIENCE & MATHEMATICS": "College of Science and Mathematics",
        "COLLEGE OF SCIENCE AND MATHEMATICS": "College of Science and Mathematics",
        "COT": "College of Technology",
        "CT": "College of Technology",
        "C.O.T.": "College of Technology",
        "COLLEGE OF TECHNOLOGY": "College of Technology",
        "CSTE": "College of Science and Technology Education",
        "C.S.T.E.": "College of Science and Technology Education",
        "COLLEGE OF SCIENCE & TECHNOLOGY EDUCATION": "College of Science and Technology Education",
        "COLLEGE OF SCIENCE AND TECHNOLOGY EDUCATION": "College of Science and Technology Education",
        "COM": "College of Medicine",
        "C.O.M.": "College of Medicine",
        "COLLEGE OF MEDICINE": "College of Medicine"
    }'::jsonb;

    r_clinic        RECORD;
    r_patient       RECORD;
    r_group         RECORD;
    r_def           RECORD;
    v_cf            JSONB;
    v_new_cf        JSONB;
    v_alias_key     TEXT;
    v_canon_key     TEXT;
    v_alias_val     TEXT;
    v_canon_val     TEXT;
    v_raw_college   TEXT;
    v_norm_college  TEXT;
    v_keeper_id     UUID;
    v_keeper_req    BOOLEAN;
    v_merged_opts   JSONB;
    v_merged_cond   JSONB;
    v_mapping_obj   JSONB;
    v_defaults_arr  JSONB;
    v_existing_cond JSONB;
    v_has_deleted_audit BOOLEAN := false;
    v_step_count    INT := 0;
    v_patients_fixed INT := 0;
    v_defs_deduped   INT := 0;
BEGIN
    SELECT (
        EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'CustomFieldDefinitions' AND column_name = 'DeletedAt'
        )
        AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'CustomFieldDefinitions' AND column_name = 'DeletedBy'
        )
    ) INTO v_has_deleted_audit;
    -- -------------------------------------------------------------------------
    -- 1. Reconcile Patients.CustomFields JSONB (alias folding + college norm)
    -- -------------------------------------------------------------------------
    FOR r_patient IN
        SELECT p."Id", p."CustomFields"
        FROM public."Patients" p
        WHERE p."IsDeleted" = false
          AND (v_target_clinic_id IS NULL OR p."ClinicId" = v_target_clinic_id)
          AND (
              p."CustomFields" ?| ARRAY(SELECT jsonb_object_keys(v_alias_pairs))
              OR v_college_map ? regexp_replace(upper(trim(COALESCE(p."CustomFields"->>'college', ''))), '\s+', ' ', 'g')
          )
    LOOP
        v_cf := COALESCE(r_patient."CustomFields", '{}'::jsonb);
        v_new_cf := v_cf;

        FOR v_alias_key, v_canon_key IN
            SELECT key, value FROM jsonb_each_text(v_alias_pairs)
        LOOP
            IF v_new_cf ? v_alias_key THEN
                v_alias_val := NULLIF(trim(COALESCE(v_new_cf->>v_alias_key, '')), '');
                v_canon_val := NULLIF(trim(COALESCE(v_new_cf->>v_canon_key, '')), '');

                IF v_alias_val IS NOT NULL AND v_canon_val IS NULL THEN
                    v_new_cf := jsonb_set(v_new_cf, ARRAY[v_canon_key], to_jsonb(v_alias_val), true);
                END IF;

                v_new_cf := v_new_cf - v_alias_key;
            END IF;
        END LOOP;

        v_raw_college := NULLIF(trim(COALESCE(v_new_cf->>'college', '')), '');
        IF v_raw_college IS NOT NULL THEN
            v_norm_college := COALESCE(
                v_college_map->>regexp_replace(upper(v_raw_college), '\s+', ' ', 'g'),
                regexp_replace(v_raw_college, '\s+', ' ', 'g')
            );
            IF v_norm_college IS DISTINCT FROM (v_new_cf->>'college') THEN
                v_new_cf := jsonb_set(v_new_cf, ARRAY['college'], to_jsonb(v_norm_college), true);
            END IF;
        END IF;

        IF v_new_cf IS DISTINCT FROM v_cf THEN
            UPDATE public."Patients"
            SET "CustomFields" = v_new_cf,
                "UpdatedAt" = now(),
                "UpdatedBy" = v_actor
            WHERE "Id" = r_patient."Id";
            v_patients_fixed := v_patients_fixed + 1;
        END IF;
    END LOOP;

    -- -------------------------------------------------------------------------
    -- 2. Deduplicate CustomFieldDefinitions per (TenantId, ClinicId)
    --    by canonical alias key and case-insensitive trimmed label
    -- -------------------------------------------------------------------------
    FOR r_clinic IN
        SELECT DISTINCT "TenantId", "ClinicId"
        FROM public."CustomFieldDefinitions"
        WHERE "IsDeleted" = false
          AND "EntityType" IN ('Patient', 'ClinicPatient')
          AND (v_target_clinic_id IS NULL OR "ClinicId" = v_target_clinic_id)
    LOOP
        -- 2a. Collapse known alias keys (e.g. degree_program -> program) and
        --     Patient vs ClinicPatient key duplicates onto a single canonical key.
        FOR r_group IN
            SELECT COALESCE(v_alias_pairs->>lower(trim("FieldKey")), lower(trim("FieldKey"))) AS canonical_key,
                   COUNT(*) AS row_count,
                   BOOL_OR(lower(trim("FieldKey")) <> COALESCE(v_alias_pairs->>lower(trim("FieldKey")), lower(trim("FieldKey")))) AS has_alias
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "EntityType" IN ('Patient', 'ClinicPatient')
            GROUP BY 1
            HAVING COUNT(*) > 1
                OR BOOL_OR(lower(trim("FieldKey")) <> COALESCE(v_alias_pairs->>lower(trim("FieldKey")), lower(trim("FieldKey"))))
        LOOP
            SELECT "Id"
            INTO v_keeper_id
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "EntityType" IN ('Patient', 'ClinicPatient')
              AND COALESCE(v_alias_pairs->>lower(trim("FieldKey")), lower(trim("FieldKey"))) = r_group.canonical_key
            ORDER BY
                CASE WHEN lower(trim("FieldKey")) = r_group.canonical_key THEN 0 ELSE 1 END,
                CASE WHEN "EntityType" = 'Patient' THEN 0 ELSE 1 END,
                CASE WHEN "IsActive" THEN 0 ELSE 1 END,
                CASE WHEN "ConditionalOptionsJson" IS NOT NULL AND trim("ConditionalOptionsJson") <> '' THEN 0 ELSE 1 END,
                CASE WHEN "IsRequired" THEN 0 ELSE 1 END,
                "DisplayOrder" ASC,
                "Id" ASC
            LIMIT 1;

            SELECT BOOL_OR("IsRequired")
            INTO v_keeper_req
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "EntityType" IN ('Patient', 'ClinicPatient')
              AND COALESCE(v_alias_pairs->>lower(trim("FieldKey")), lower(trim("FieldKey"))) = r_group.canonical_key;

            -- Soft-delete superseded duplicates first so unique index never collides
            IF v_has_deleted_audit THEN
                EXECUTE '
                    UPDATE public."CustomFieldDefinitions"
                    SET "IsActive" = false,
                        "IsDeleted" = true,
                        "DeletedAt" = now(),
                        "DeletedBy" = $1,
                        "UpdatedAt" = now(),
                        "UpdatedBy" = $1
                    WHERE "TenantId" = $2
                      AND "ClinicId" = $3
                      AND "IsDeleted" = false
                      AND "EntityType" IN (''Patient'', ''ClinicPatient'')
                      AND COALESCE($4->>lower(trim("FieldKey")), lower(trim("FieldKey"))) = $5
                      AND "Id" <> $6'
                USING v_actor, r_clinic."TenantId", r_clinic."ClinicId", v_alias_pairs, r_group.canonical_key, v_keeper_id;
            ELSE
                UPDATE public."CustomFieldDefinitions"
                SET "IsActive" = false,
                    "IsDeleted" = true,
                    "UpdatedAt" = now(),
                    "UpdatedBy" = v_actor
                WHERE "TenantId" = r_clinic."TenantId"
                  AND "ClinicId" = r_clinic."ClinicId"
                  AND "IsDeleted" = false
                  AND "EntityType" IN ('Patient', 'ClinicPatient')
                  AND COALESCE(v_alias_pairs->>lower(trim("FieldKey")), lower(trim("FieldKey"))) = r_group.canonical_key
                  AND "Id" <> v_keeper_id;
            END IF;

            GET DIAGNOSTICS v_step_count = ROW_COUNT;
            v_defs_deduped := v_defs_deduped + v_step_count;

            -- Canonicalize keeper key, entity type, and merged IsRequired flag
            UPDATE public."CustomFieldDefinitions"
            SET "EntityType" = 'Patient',
                "FieldKey" = r_group.canonical_key,
                "IsRequired" = COALESCE(v_keeper_req, "IsRequired"),
                "UpdatedAt" = now(),
                "UpdatedBy" = v_actor
            WHERE "Id" = v_keeper_id
              AND (
                  "EntityType" <> 'Patient'
                  OR "FieldKey" <> r_group.canonical_key
                  OR "IsRequired" IS DISTINCT FROM COALESCE(v_keeper_req, "IsRequired")
              );
        END LOOP;

        -- 2b. Collapse remaining active duplicate-label rows (e.g., custom key with same label)
        FOR r_group IN
            SELECT regexp_replace(lower(trim("Label")), '\s+', ' ', 'g') AS norm_label
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "IsActive" = true
              AND "EntityType" IN ('Patient', 'ClinicPatient')
            GROUP BY 1
            HAVING COUNT(*) > 1
        LOOP
            SELECT "Id"
            INTO v_keeper_id
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "IsActive" = true
              AND "EntityType" IN ('Patient', 'ClinicPatient')
              AND regexp_replace(lower(trim("Label")), '\s+', ' ', 'g') = r_group.norm_label
            ORDER BY
                CASE WHEN "ConditionalOptionsJson" IS NOT NULL AND trim("ConditionalOptionsJson") <> '' THEN 0 ELSE 1 END,
                CASE WHEN "IsRequired" THEN 0 ELSE 1 END,
                CASE WHEN "EntityType" = 'Patient' THEN 0 ELSE 1 END,
                "DisplayOrder" ASC,
                "Id" ASC
            LIMIT 1;

            -- Fold patient values from any non-keeper duplicate field key into keeper's key before soft-deleting
            SELECT "FieldKey" INTO v_canon_key FROM public."CustomFieldDefinitions" WHERE "Id" = v_keeper_id;

            FOR r_def IN
                SELECT "Id", "FieldKey"
                FROM public."CustomFieldDefinitions"
                WHERE "TenantId" = r_clinic."TenantId"
                  AND "ClinicId" = r_clinic."ClinicId"
                  AND "IsDeleted" = false
                  AND "IsActive" = true
                  AND "EntityType" IN ('Patient', 'ClinicPatient')
                  AND regexp_replace(lower(trim("Label")), '\s+', ' ', 'g') = r_group.norm_label
                  AND "Id" <> v_keeper_id
            LOOP
                UPDATE public."Patients"
                SET "CustomFields" = (
                        CASE
                            WHEN NULLIF(trim(COALESCE("CustomFields"->>v_canon_key, '')), '') IS NULL
                             AND NULLIF(trim(COALESCE("CustomFields"->>r_def."FieldKey", '')), '') IS NOT NULL
                            THEN jsonb_set("CustomFields", ARRAY[v_canon_key], to_jsonb(trim("CustomFields"->>r_def."FieldKey")), true)
                            ELSE "CustomFields"
                        END
                    ) - r_def."FieldKey",
                    "UpdatedAt" = now(),
                    "UpdatedBy" = v_actor
                WHERE "TenantId" = r_clinic."TenantId"
                  AND "ClinicId" = r_clinic."ClinicId"
                  AND "IsDeleted" = false
                  AND "CustomFields" ? r_def."FieldKey";

                IF v_has_deleted_audit THEN
                    EXECUTE '
                        UPDATE public."CustomFieldDefinitions"
                        SET "IsActive" = false,
                            "IsDeleted" = true,
                            "DeletedAt" = now(),
                            "DeletedBy" = $1,
                            "UpdatedAt" = now(),
                            "UpdatedBy" = $1
                        WHERE "Id" = $2'
                    USING v_actor, r_def."Id";
                ELSE
                    UPDATE public."CustomFieldDefinitions"
                    SET "IsActive" = false,
                        "IsDeleted" = true,
                        "UpdatedAt" = now(),
                        "UpdatedBy" = v_actor
                    WHERE "Id" = r_def."Id";
                END IF;
                v_defs_deduped := v_defs_deduped + 1;
            END LOOP;
        END LOOP;

        -- ---------------------------------------------------------------------
        -- 3a. Normalize & deduplicate `college` OptionsJson
        -- ---------------------------------------------------------------------
        FOR r_def IN
            SELECT "Id", "OptionsJson"
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "IsActive" = true
              AND "EntityType" IN ('Patient', 'ClinicPatient')
              AND "FieldKey" = 'college'
        LOOP
            WITH raw_opts AS (
                SELECT trim(val) AS opt
                FROM jsonb_array_elements_text(
                    CASE
                        WHEN r_def."OptionsJson" IS NOT NULL AND left(trim(r_def."OptionsJson"), 1) = '['
                        THEN r_def."OptionsJson"::jsonb
                        ELSE '[]'::jsonb
                    END
                ) AS t(val)
                UNION
                SELECT trim(p."CustomFields"->>'college') AS opt
                FROM public."Patients" p
                WHERE p."TenantId" = r_clinic."TenantId"
                  AND p."ClinicId" = r_clinic."ClinicId"
                  AND p."IsDeleted" = false
                  AND NULLIF(trim(COALESCE(p."CustomFields"->>'college', '')), '') IS NOT NULL
            ),
            normalized_opts AS (
                SELECT DISTINCT ON (lower(norm_opt)) norm_opt
                FROM (
                    SELECT COALESCE(
                        v_college_map->>regexp_replace(upper(opt), '\s+', ' ', 'g'),
                        regexp_replace(opt, '\s+', ' ', 'g')
                    ) AS norm_opt
                    FROM raw_opts
                    WHERE opt IS NOT NULL AND opt <> ''
                ) sub
                ORDER BY lower(norm_opt), norm_opt
            )
            SELECT COALESCE(jsonb_agg(norm_opt ORDER BY norm_opt), '[]'::jsonb)
            INTO v_merged_opts
            FROM normalized_opts;

            IF v_merged_opts::text IS DISTINCT FROM COALESCE(r_def."OptionsJson", '') THEN
                UPDATE public."CustomFieldDefinitions"
                SET "OptionsJson" = v_merged_opts::text,
                    "UpdatedAt" = now(),
                    "UpdatedBy" = v_actor
                WHERE "Id" = r_def."Id";
            END IF;
        END LOOP;

        -- ---------------------------------------------------------------------
        -- 3b. Normalize & enrich `program` ConditionalOptionsJson.mapping
        -- ---------------------------------------------------------------------
        FOR r_def IN
            SELECT "Id", "ConditionalOptionsJson"
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = r_clinic."TenantId"
              AND "ClinicId" = r_clinic."ClinicId"
              AND "IsDeleted" = false
              AND "IsActive" = true
              AND "EntityType" IN ('Patient', 'ClinicPatient')
              AND "FieldKey" = 'program'
              AND "ConditionalOptionsJson" IS NOT NULL
              AND trim("ConditionalOptionsJson") <> ''
        LOOP
            v_existing_cond := r_def."ConditionalOptionsJson"::jsonb;
            v_defaults_arr := COALESCE(v_existing_cond->'defaultOptions', '[]'::jsonb);

            WITH existing_pairs AS (
                SELECT COALESCE(
                           v_college_map->>regexp_replace(upper(trim(m.key)), '\s+', ' ', 'g'),
                           regexp_replace(trim(m.key), '\s+', ' ', 'g')
                       ) AS college_name,
                       trim(prog.val) AS program_name
                FROM jsonb_each(COALESCE(v_existing_cond->'mapping', '{}'::jsonb)) AS m(key, arr)
                CROSS JOIN LATERAL jsonb_array_elements_text(
                    CASE WHEN jsonb_typeof(m.arr) = 'array' THEN m.arr ELSE '[]'::jsonb END
                ) AS prog(val)
                WHERE NULLIF(trim(m.key), '') IS NOT NULL
                  AND NULLIF(trim(prog.val), '') IS NOT NULL
            ),
            patient_pairs AS (
                SELECT COALESCE(
                           v_college_map->>regexp_replace(upper(trim(p."CustomFields"->>'college')), '\s+', ' ', 'g'),
                           regexp_replace(trim(p."CustomFields"->>'college'), '\s+', ' ', 'g')
                       ) AS college_name,
                       trim(p."CustomFields"->>'program') AS program_name
                FROM public."Patients" p
                WHERE p."TenantId" = r_clinic."TenantId"
                  AND p."ClinicId" = r_clinic."ClinicId"
                  AND p."IsDeleted" = false
                  AND NULLIF(trim(COALESCE(p."CustomFields"->>'college', '')), '') IS NOT NULL
                  AND NULLIF(trim(COALESCE(p."CustomFields"->>'program', '')), '') IS NOT NULL
            ),
            all_pairs AS (
                SELECT DISTINCT ON (lower(college_name), lower(program_name))
                       college_name,
                       program_name
                FROM (
                    SELECT college_name, program_name FROM existing_pairs
                    UNION ALL
                    SELECT college_name, program_name FROM patient_pairs
                ) u
                ORDER BY lower(college_name), lower(program_name), college_name, program_name
            ),
            grouped_pairs AS (
                SELECT college_name,
                       jsonb_agg(program_name ORDER BY lower(program_name), program_name) AS programs
                FROM all_pairs
                GROUP BY college_name
            )
            SELECT COALESCE(jsonb_object_agg(college_name, programs ORDER BY college_name), '{}'::jsonb)
            INTO v_mapping_obj
            FROM grouped_pairs;

            v_merged_cond := jsonb_build_object(
                'parentField', COALESCE(NULLIF(trim(v_existing_cond->>'parentField'), ''), 'college'),
                'mapping', v_mapping_obj,
                'defaultOptions', v_defaults_arr
            );

            IF v_merged_cond::text IS DISTINCT FROM r_def."ConditionalOptionsJson" THEN
                UPDATE public."CustomFieldDefinitions"
                SET "ConditionalOptionsJson" = v_merged_cond::text,
                    "UpdatedAt" = now(),
                    "UpdatedBy" = v_actor
                WHERE "Id" = r_def."Id";
            END IF;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'Issue #317 remediation complete: % patient payload(s) normalized, % duplicate field definition(s) retired.', v_patients_fixed, v_defs_deduped;
END
$$;

COMMIT;
