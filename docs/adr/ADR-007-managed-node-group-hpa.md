# ADR-007 — Managed Node Group con HPA y Cluster Autoscaler

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (tamaño por perfil, Cluster Autoscaler y `behavior` del HPA el 2026-12-11, BM-35)
- **Requerimientos relacionados:** REQ-22, REQ-18

## Contexto

REQ-22 exige orquestación en Amazon EKS con autoescalado. En AWS Academy Learner Lab no se pueden crear roles IAM, políticas, proveedores OIDC ni colas de interrupción con permisos propios; los tipos de instancia están limitados a familias pequeñas hasta tamaño medium; y el clúster existe solo durante cada ciclo efímero (§13.2, ADR-013). La demostración de elasticidad debe ser reproducible dentro de sesiones de ≈ 4 h y del tope de USD 20.

## Decisión

> **Tamaño de PROD (2027-01-01, BM-64):** min 6 / desired 6 / max 7. Con 4 nodos, drenar uno dejaba pods sin sitio. Los tamaños que siguen son los de BM-35; los vigentes y el límite de instancias están en [ADR-013](ADR-013-perfil-aws-academy.md#capacidad-bm-64).

> **Alcance (2026-12-28):** PROD despliega 13 servicios, no 16 ([ADR-016](ADR-016-recorte-13-servicios.md)).

**Cómputo — Managed Node Group con LabRole** (`node_role_arn = data.aws_iam_role.lab.arn`), §13.4:

| Parámetro | QA (`--profile integration`) | PROD (`--profile full`) |
|---|---|---|
| Instancia | t3.medium (t4g.medium si el laboratorio lo permite) | t3.medium (t4g.medium si el laboratorio lo permite) |
| Capacidad | ON_DEMAND | ON_DEMAND |
| Nodos | 3 fijos (min 3 / desired 3 / max 3) | min 3 / desired 3 / max 4, con Cluster Autoscaler |
| Disco | gp3 30 GiB por nodo | gp3 30 GiB por nodo |

- VPC CNI con *prefix delegation* (`ENABLE_PREFIX_DELEGATION=true`, `maxPods=110`) para que el límite de pods lo marque la memoria y no las ENI.
- **Cluster Autoscaler en PROD (BM-35):** el escalado del node group (3 → 4) lo hace Cluster Autoscaler 1.37.0 (chart 9.61.0), con autodiscovery por las etiquetas del ASG y `LabRole` por IMDS (ADR-013). Verificado en QA el 2026-12-11 con el máximo subido a 4 de forma temporal:
  - un pod que no cabía disparó `3->4` en 11 s y quedó `Running` en el nodo nuevo a los 54 s;
  - al borrarlo, el nodo se retiró a los 168 s (con `scale-down-unneeded-time` reducido a 1 min solo para la prueba; en PROD se usan los 10 min por defecto);
  - `LabRole` permitió `SetDesiredCapacity` y `TerminateInstanceInAutoScalingGroup` sin errores.
- QA usa 3 nodos fijos: con 2 nodos, la plataforma y los 4 servicios de H2 llegaban al 96 % de la memoria asignable (BM-34).

**Pods — HPA con metrics-server:**

- El chart genérico `infra/helm/bm-service` incluye `hpa` (por defecto `minReplicas: 1`, `maxReplicas: 4`, CPU 70 %), PodDisruptionBudget y *readiness probes*.
- En PROD, los servicios arrancan con 2 réplicas (REQ-18) y `order-command-service` escala de 2 a 3 réplicas bajo k6; en QA el HPA se configura y se verifica con `kubectl get hpa`, sin prueba de carga.
- **`behavior.scaleUp` (BM-35):** ventana de estabilización de 180 s y como máximo 1 pod cada 60 s, para que el pico de CPU de una JVM en frío no agregue réplicas (motivo y mediciones en ADR-013).
- Solo se despliega el subconjunto del hito y sus dependencias en QA; los 16 servicios en PROD.

## Alternativas consideradas

- **Karpenter (aprovisionamiento JIT < 60 s, bin-packing, Spot, Graviton):** descartada. Requiere crear roles, `iam:PassRole` sobre roles específicos, una cola SQS de interrupción y permisos IRSA, imposibles con LabRole (§13.2). Además, sus NodePools seleccionan familias de instancia por encima del tamaño medium permitido.
- **EKS Auto Mode:** descartada por las mismas restricciones de IAM.
- **Escalado manual del node group (decisión anterior a BM-35):** descartado. Cluster Autoscaler funciona con `LabRole` (verificado en BM-35) y agrega el 4.º nodo solo mientras hace falta, en lugar de pagarlo durante todo el ciclo.
- **KEDA para escalar consumidores por lag de Kafka o longitud de cola:** descartada. No está contemplada en el presupuesto de memoria del §13.4; el HPA por CPU cubre la demostración de REQ-22.
- **Capacidad Spot:** descartada. No aporta ahorro relevante en sesiones cortas y añade interrupciones durante la grabación de evidencia.

## Consecuencias

**Positivas**

- Funciona íntegramente con LabRole, sin IAM adicional.
- Comportamiento predecible y repetible en cada ciclo efímero.
- La elasticidad de pods (HPA) y la resiliencia (réplicas, PDB, *readiness probes*) se demuestran en PROD con k6.

**Negativas**

- El 4.º nodo tarda ≈ 1 min en estar disponible (más que Karpenter) y Cluster Autoscaler no consolida pods entre nodos; solo retira nodos vacíos o poco usados.
- Cluster Autoscaler hereda los permisos amplios de `LabRole` por IMDS (ADR-013, controles compensatorios).
- Con 3 × 4 GiB (≈ 9,6 GiB asignables) el estado estable de PROD cabe en 3 nodos, pero el pico del HPA necesita el 4.º; los límites de recursos deben respetarse estrictamente.
