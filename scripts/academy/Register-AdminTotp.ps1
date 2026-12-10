<#
.SYNOPSIS
  Registers the TOTP authenticator of the GLOBAL_ADMIN seed user (bm-global-admin) and only
  then adds the user to the GLOBAL_ADMIN group (ADR-014).

.DESCRIPTION
  Run once per Learner Lab account, after scripts/academy/bootstrap.sh, with the lab
  credentials in ~/.aws/credentials. Needs the AWS CLI v2 and your phone with an
  authenticator app (Google Authenticator, Microsoft Authenticator, Authy...).

  Order (the pre-token-generation Lambda blocks GLOBAL_ADMIN on bm-api, and bm-admin does
  not grant the aws.cognito.signin.user.admin scope that AssociateSoftwareToken needs):
    1. InitiateAuth (USER_PASSWORD_AUTH, bm-api) while the user is not yet in GLOBAL_ADMIN.
    2. AssociateSoftwareToken -> shows the otpauth:// URI and the secret as text.
    3. VerifySoftwareToken with the 6-digit code you type.
    4. AdminSetUserMFAPreference: TOTP enabled and preferred.
    5. AdminAddUserToGroup GLOBAL_ADMIN.
    6. AdminUserGlobalSignOut: revokes the token used for the setup.
  The password is read from SSM Parameter Store or ~/.barriomarket/cognito-<account>.env and
  is never printed. The TOTP secret is shown once on screen and is not stored anywhere.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/academy/Register-AdminTotp.ps1
#>
[CmdletBinding()]
param(
    [string] $Region = 'us-east-1',
    [string] $UserPoolName = 'bm-academy-users',
    [string] $Username = 'bm-global-admin',
    [string] $Issuer = 'BarrioMarket'
)

$ErrorActionPreference = 'Stop'
$AdminGroup = 'GLOBAL_ADMIN'

function Invoke-Aws {
    param([Parameter(ValueFromRemainingArguments = $true)] [string[]] $Arguments)
    $output = & aws @Arguments --region $Region --output json
    if ($LASTEXITCODE -ne 0) { throw "aws $($Arguments[0]) $($Arguments[1]) failed (exit $LASTEXITCODE)." }
    if ($output) { return ($output -join "`n") | ConvertFrom-Json }
}

function Get-SeedPassword {
    param([string] $Account, [string] $User)
    $value = & aws ssm get-parameter --region $Region --name "/barriomarket/cognito/$User/password" `
        --with-decryption --query Parameter.Value --output text 2>$null
    if ($LASTEXITCODE -eq 0 -and $value -and $value -ne 'None') { return $value.Trim() }
    $file = Join-Path $HOME ".barriomarket\cognito-$Account.env"
    if (Test-Path $file) {
        $line = Get-Content $file | Where-Object { $_ -like "$User=*" } | Select-Object -Last 1
        if ($line) { return $line.Substring($User.Length + 1).Trim() }
    }
    throw "No stored password for $User. Run bash scripts/academy/bootstrap.sh first."
}

Write-Host "[totp] Checking AWS credentials..."
$account = (& aws sts get-caller-identity --query Account --output text)
if ($LASTEXITCODE -ne 0 -or -not $account) {
    throw 'AWS credentials are missing or expired. Start the Learner Lab and refresh ~/.aws/credentials.'
}
$account = $account.Trim()

$pool = (Invoke-Aws cognito-idp list-user-pools --max-results 60).UserPools |
    Where-Object { $_.Name -eq $UserPoolName } | Select-Object -First 1
if (-not $pool) { throw "User pool $UserPoolName not found. Run bash scripts/academy/bootstrap.sh first." }
$client = (Invoke-Aws cognito-idp list-user-pool-clients --user-pool-id $pool.Id --max-results 60).UserPoolClients |
    Where-Object { $_.ClientName -eq 'bm-api' } | Select-Object -First 1
if (-not $client) { throw 'App client bm-api not found.' }

$user = Invoke-Aws cognito-idp admin-get-user --user-pool-id $pool.Id --username $Username
$groups = (Invoke-Aws cognito-idp admin-list-groups-for-user --user-pool-id $pool.Id --username $Username).Groups |
    ForEach-Object { $_.GroupName }
if ($user.UserMFASettingList -contains 'SOFTWARE_TOKEN_MFA') {
    if ($groups -notcontains $AdminGroup) {
        Invoke-Aws cognito-idp admin-add-user-to-group --user-pool-id $pool.Id --username $Username --group-name $AdminGroup | Out-Null
    }
    Write-Host "[totp] $Username already has TOTP and is in $AdminGroup. Nothing to do."
    return
}
if ($groups -contains $AdminGroup) {
    # Without TOTP the account must not keep the privileged group; it is added back at the end.
    Invoke-Aws cognito-idp admin-remove-user-from-group --user-pool-id $pool.Id --username $Username --group-name $AdminGroup | Out-Null
}

Write-Host "[totp] 1/6 Signing in as $Username through bm-api (not yet in $AdminGroup)..."
$password = Get-SeedPassword -Account $account -User $Username
$auth = Invoke-Aws cognito-idp initiate-auth --client-id $client.ClientId --auth-flow USER_PASSWORD_AUTH `
    --auth-parameters "USERNAME=$Username,PASSWORD=$password"
Remove-Variable password
if (-not $auth.AuthenticationResult) { throw "Unexpected challenge: $($auth.ChallengeName)" }
$accessToken = $auth.AuthenticationResult.AccessToken

try {
    Write-Host "[totp] 2/6 AssociateSoftwareToken..."
    $secret = (Invoke-Aws cognito-idp associate-software-token --access-token $accessToken).SecretCode
    $label = [uri]::EscapeDataString("${Issuer}:$Username")
    $uri = "otpauth://totp/${label}?secret=$secret&issuer=$([uri]::EscapeDataString($Issuer))&algorithm=SHA1&digits=6&period=30"
    Write-Host ''
    Write-Host 'Add this account to your authenticator app (choose "enter a setup key" if it cannot read a URI):'
    Write-Host "  Account : ${Issuer}:$Username"
    Write-Host "  Key     : $secret"
    Write-Host "  URI     : $uri"
    Write-Host '  (To scan it as a QR code, paste the URI into a QR generator you trust, offline if possible.)'
    Write-Host ''

    $code = Read-Host '[totp] 3/6 Type the 6-digit code shown by the app'
    if ($code -notmatch '^\d{6}$') { throw 'The code must have 6 digits.' }
    $verify = Invoke-Aws cognito-idp verify-software-token --access-token $accessToken --user-code $code `
        --friendly-device-name 'bm-admin-authenticator'
    if ($verify.Status -ne 'SUCCESS') { throw "VerifySoftwareToken returned $($verify.Status)." }
    Remove-Variable secret, uri, code

    Write-Host '[totp] 4/6 TOTP enabled and preferred...'
    Invoke-Aws cognito-idp admin-set-user-mfa-preference --user-pool-id $pool.Id --username $Username `
        --software-token-mfa-settings 'Enabled=true,PreferredMfa=true' | Out-Null

    Write-Host "[totp] 5/6 Adding $Username to $AdminGroup..."
    Invoke-Aws cognito-idp admin-add-user-to-group --user-pool-id $pool.Id --username $Username --group-name $AdminGroup | Out-Null
}
finally {
    Write-Host '[totp] 6/6 Revoking the setup session (global sign-out)...'
    & aws cognito-idp admin-user-global-sign-out --region $Region --user-pool-id $pool.Id --username $Username | Out-Null
    Remove-Variable accessToken -ErrorAction SilentlyContinue
}

Write-Host "[totp] Done. $Username now signs in only through the bm-admin managed login with TOTP."
