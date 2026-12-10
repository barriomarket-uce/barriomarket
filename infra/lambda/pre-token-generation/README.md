# pre-token-generation

AWS Lambda (Python 3.12) attached to the Cognito user pool `bm-academy-users` as its
**Pre Token Generation** trigger, event version `V2_0`. Deployed by the persistent AWS
Academy stack (`infra/terraform/envs/academy-persistent/cognito.tf`); it runs with `LabRole`.

Rules (ADR-014):

- The user attribute `custom:tenant_id` is copied to the **access token** as the claim
  `tenant_id`. Users without the attribute (the global administrator) get no claim.
- A member of `GLOBAL_ADMIN` can only obtain tokens through the `bm-admin` app client
  (managed login with TOTP, without the `aws.cognito.signin.user.admin` scope). Through any
  other client the function raises and Cognito fails the sign-in (also on refresh), so an
  administrator never holds a token that could turn off their own MFA.
- The `bm-admin` client id comes from the `ADMIN_CLIENT_ID` environment variable. Without it
  every sign-in fails (fail closed).

`claims.py` holds the pure rules; `handler.py` is the Cognito adapter. Logs carry no personal
data (no username, e-mail or token).

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```
