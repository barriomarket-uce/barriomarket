# ADR-007 — Managed Node Group con HPA

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-22, REQ-18

## Contexto

REQ-22 exige orquestación en Amazon EKS con autoescalado. En AWS Academy Learner Lab no se pueden crear roles IAM, políticas, proveedores OIDC ni colas de interrupción con permisos propios; los tipos de instancia están limitados a familias pequeñas hasta tamaño medium; y el clúster existe solo durante cada ciclo efímero (§13.2, ADR-013). La demostración de elasticidad debe ser reproducible dentro de sesiones de ≈ 4 h y del tope de USD 20.

## Decisión

**Cómputo — Managed Node Group con LabRole** (`node_role_arn = data.aws_iam_role.lab.arn`), §13.4:

| Parámetro | QA (`--profile integration`) | PROD (`--profile full`) |
|---|---|---|
| Instancia | t3.medium (t4g.medium si el laboratorio lo permite) | t3.medium (t4g.medium si el laboratorio lo permite) |
| Capacidad | ON_DEMAND | ON_DEMAND |
| Nodos | 2 | min 2 / desired 3 / max 4 |
| Disco | gp3 30 GiB por nodo | gp3 30 GiB por nodo |

- VPC CNI con *prefix delegation* (`ENABLE_PREFIX_DELEGATION=true`, `maxPods=110`) para que el límite de pods lo marque la memoria y no las ENI.
- El escalado del node group (3 → 4) se hace por script o ajuste manual durante la demostración de elasticidad.

**Pods — HPA con metrics-server:**

- El chart genérico `infra/helm/bm-service` incluye `hpa` (por defecto `minReplicas: 1`, `maxReplicas: 4`, CPU 70 %), PodDisruptionBudget y *readiness probes*.
- En PROD, `order-command-service` escala de 1 a 3 réplicas bajo k6; en QA el HPA se configura y se verifica con `kubectl get hpa`, sin prueba de carga.
- Solo se despliega el subconjunto del hito y sus dependencias en QA; los 16 servicios en PROD.

## Alternativas consideradas

- **Karpenter (aprovisionamiento JIT < 60 s, bin-packing, Spot, Graviton):** descartada. Requiere crear roles, `iam:PassRole` sobre roles específicos, una cola SQS de interrupción y permisos IRSA, imposibles con LabRole (§13.2). Además, sus NodePools seleccionan familias de instancia por encima del tamaño medium permitido.
- **EKS Auto Mode:** descartada por las mismas restricciones de IAM.
- **Cluster Autoscaler:** no se adopta por defecto. Solo sería viable si LabRole concede permisos de Auto Scaling; el escalado manual del node group basta para la demostración.
- **KEDA para escalar consumidores por lag de Kafka o longitud de cola:** descartada. No está contemplada en el presupuesto de memoria del §13.4; el HPA por CPU cubre la demostración de REQ-22.
- **Capacidad Spot:** descartada. No aporta ahorro relevante en sesiones cortas y añade interrupciones durante la grabación de evidencia.

## Consecuencias

**Positivas**

- Funciona íntegramente con LabRole, sin IAM adicional.
- Comportamiento predecible y repetible en cada ciclo efímero.
- La elasticidad de pods (HPA) y la resiliencia (réplicas, PDB, *readiness probes*) se demuestran en PROD con k6.

**Negativas**

- No hay aprovisionamiento automático de nodos en segundos ni consolidación activa; el cuarto nodo se agrega por script.
- Con 3 × 4 GiB (≈ 10,5 GiB asignables) el margen de memoria del perfil completo es ≈ 12 %; los límites de recursos deben respetarse estrictamente.
