# Origen de las skills

- `impeccable/`: de https://github.com/pbakaus/impeccable (commit bc91dce, v4.13.8), carpeta `.claude/skills/impeccable`. Solo se copiaron `SKILL.md` y `reference/` (instrucciones). Se dejó fuera `scripts/`, que descarga y ejecuta un programa de internet; la skill ya trae un modo para trabajar sin él ("Launcher unavailable").
- `security-audit/`: de https://github.com/cloudflare/security-audit-skill (commit b76cf16), carpeta `skills/security-audit`, completa. Sus scripts corren en local; el único paso que usa internet (revisar dependencias en OSV) pide permiso antes.
- `frontend-design/`: skill oficial de Anthropic, de https://github.com/anthropics/skills (rama main, 11 dic 2026), carpeta `skills/frontend-design`. Solo texto (SKILL.md + licencia), sin scripts.
