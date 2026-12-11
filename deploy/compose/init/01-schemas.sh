#!/bin/sh
# Creates the 13 service schemas and roles with infra/sql/bm-schemas.sql, the same script that
# up.sh runs against RDS. Development passwords only (dev_<role>); never used in AWS.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v pw_auth=dev_auth -v pw_order_cmd=dev_order_cmd -v pw_order_qry=dev_order_qry \
  -v pw_payment=dev_payment -v pw_inventory=dev_inventory -v pw_catalog=dev_catalog \
  -v pw_fleet=dev_fleet -v pw_billing=dev_billing -v pw_notification=dev_notification \
  -v pw_reporting=dev_reporting -v pw_ai=dev_ai -v pw_merchant=dev_merchant \
  -v pw_n8n=dev_n8n -v pw_backup=dev_backup \
  -f /schemas/bm-schemas.sql
