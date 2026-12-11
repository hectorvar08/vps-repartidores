# Origen de las skills

- `impeccable/`: de https://github.com/pbakaus/impeccable (commit bc91dce, v4.13.8), carpeta `.claude/skills/impeccable`. Solo se copiaron `SKILL.md` y `reference/` (instrucciones). Se dejó fuera `scripts/`, que descarga y ejecuta un programa de internet; la skill ya trae un modo para trabajar sin él ("Launcher unavailable").
- `security-audit/`: de https://github.com/cloudflare/security-audit-skill (commit b76cf16), carpeta `skills/security-audit`, completa. Sus scripts corren en local; el único paso que usa internet (revisar dependencias en OSV) pide permiso antes.
