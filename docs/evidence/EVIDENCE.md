# Índice de Evidencias — BarrioMarket

Registro de los videos que evidencian cada requerimiento `[REQ-XX]`. Un requerimiento solo se marca como completado en `docs/PROGRESS.md` si referencia al menos un ID de esta tabla.

## Índice

| ID | Fecha | Hito | REQ | Entorno | Enlace | Commit | Duración ciclo | Costo estimado (USD) | Saldo Learner Lab (USD) |
|---|---|---|---|---|---|---|---|---|---|
| EV-H1-01 | 2026-12-01 | H1 | REQ-12, REQ-13, REQ-14, REQ-15, REQ-17, REQ-18, REQ-22 | QA | [video](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing) | `c94078b` (rama `infra/BM-22-first-qa-cycle`) | 1 h 27 min (`down.sh` 9 min 16 s) | 0.32 | 50.00 (sin reflejar aún la sesión; el Learner Lab actualiza el saldo con varias horas de retraso) |
| EV-H2-02 | 2026-12-10 | H2 | REQ-02, REQ-04, REQ-15, REQ-16, REQ-22 | QA | [video](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing) | `5da7059` (rama `qa`; documentado en `docs/BM-30-qa-cycle-h2`) | 1 h 44 min (`up.sh` 32 min 56 s, `down.sh` 9 min 25 s) | 0.38 | 49.70 ("Used $0.3 of $50" al cerrar; sin reflejar aún la sesión) |
| EV-H2-03 | 2026-12-10 | H2 | REQ-05, REQ-14, REQ-23 (solo checkpoints QA: NetworkPolicy, Ingress y plugins de Kong; smoke por Kong con 201, 401, 403 y 429; claims del access token) | QA | [video](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing) (`EV-H2-03_REQ-05_identidad-kong-qa_2026-12-10.mp4`) | `c5b4893` (rama `infra/BM-32-identity-cognito-kong`) | 1 h 04 min (`up.sh` 28 min 55 s, `down.sh` 10 min 0 s) | 0.24 | 49.70 ("Used $0.3 of $50" al cerrar; sin reflejar aún las sesiones 3 y 4; referencia: `cost-meter.sh`, USD 1.07 acumulado) |
| EV-H2-01 | 2026-12-24 | H2 | REQ-02, REQ-04, REQ-10, REQ-14, REQ-16, REQ-21 | PROD | [video](https://drive.google.com/file/d/1gw7f9G92WaDbsbcZjsHrNnojmVnZhmlH/view?usp=sharing) | `7b6f2a5` (rama `qa`; documentado en `docs/BM-25-prod-cycle-h2`) | 2 h 25 min (`up.sh` 25 min 53 s, `down.sh` 13 min 2 s) | 0.82 | 48.80 ("Used $1.2 of $50" al cerrar) |
| EV-H2-04 | 2026-12-24 | H2 | REQ-08, REQ-16, REQ-22 (parcial: sin escalado del HPA) | PROD | [video](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing) (`EV-H2-04_REQ-08_carga-autoescalado-prod_2026-12-24.mp4`) | `7b6f2a5` (rama `qa`; documentado en `docs/BM-25-prod-cycle-h2`) | 2 h 25 min (`up.sh` 25 min 53 s, `down.sh` 13 min 2 s) | 0.82 | 48.80 ("Used $1.2 of $50" al cerrar) |

- **Entorno:** `Local` (Docker Compose), `QA` (`scripts/academy/up.sh --profile integration`) o `PROD` (`scripts/academy/up.sh --profile full`).
- **Commit:** SHA corto del commit demostrado.
- **Duración ciclo**, **Costo estimado** y **Saldo Learner Lab:** solo en QA y PROD; en Local se registra `—`, `0,00` y el saldo vigente.

## Convención de nombres de los videos

```text
EV-<hito>-<nn>_<req-principal>_<slug>_<AAAA-MM-DD>.mp4
```

Ejemplo: `EV-H3-01_REQ-15_asignacion-concurrente_2026-12-03.mp4`.

- Duración de 3 a 6 minutos; un objetivo por video.
- Guion: (1) objetivo y `[REQ-XX]` cubiertos; (2) estado inicial (`docker compose ps` o `kubectl get nodes,pods -A`); (3) ejecución del flujo; (4) evidencia medible (métrica, log, tabla o respuesta HTTP); (5) cierre: en QA y PROD, `down.sh` terminado y verificación de cero recursos.
- Almacenamiento fuera del repositorio (YouTube no listado o Google Drive institucional); en el repositorio solo se registra el enlace en esta tabla.

## Checklist de cierre de cada ciclo QA o PROD

- [ ] `scripts/academy/down.sh` completado sin recursos huérfanos (EKS, NLB, EBS, NAT, ENI).
- [ ] Saldo del Learner Lab anotado en esta tabla y en la Sección 4.2 de `docs/PROGRESS.md`.
- [ ] Video publicado y enlazado; `docs/PROGRESS.md` actualizado con los `[REQ-XX]` evidenciados.
