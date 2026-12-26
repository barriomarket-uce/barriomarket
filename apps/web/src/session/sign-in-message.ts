import { NetworkError, TimeoutError } from '../api/errors';
import { ChallengeError, CognitoError } from './cognito';

const WRONG_CREDENTIALS = 'Usuario o contraseña incorrectos.';
const TOO_MANY_ATTEMPTS = 'Demasiados intentos. Espera unos minutos y vuelve a intentar.';
const TEMPORARY_PASSWORD = 'Tu contraseña es temporal. Pide a un administrador que te asigne la definitiva.';
const ADMINISTRATION = 'Las cuentas de administración no ingresan por esta página.';
const NO_NETWORK = 'No hay conexión. Revisa tu internet y vuelve a intentar.';
const OTHER = 'No pudimos iniciar tu sesión. Vuelve a intentar en un momento.';

/** Text for a failed sign-in. It never tells whether the user exists. */
export function signInMessage(error: unknown): string {
  if (error instanceof TimeoutError) return OTHER;
  if (error instanceof NetworkError) return NO_NETWORK;
  if (error instanceof ChallengeError) {
    if (error.challenge === 'NEW_PASSWORD_REQUIRED') return TEMPORARY_PASSWORD;
    // Only GLOBAL_ADMIN has a second factor; the Lambda of the pool refuses it after the code
    if (error.challenge.includes('MFA')) return ADMINISTRATION;
    return OTHER;
  }
  if (!(error instanceof CognitoError)) return OTHER;
  switch (error.type) {
    case 'NotAuthorizedException':
      // Cognito reports its lockout with the type of a wrong password
      return /attempts exceeded/i.test(error.message) ? TOO_MANY_ATTEMPTS : WRONG_CREDENTIALS;
    case 'UserNotFoundException':
      return WRONG_CREDENTIALS;
    case 'TooManyRequestsException':
    case 'LimitExceededException':
      return TOO_MANY_ATTEMPTS;
    case 'UserLambdaValidationException':
      return ADMINISTRATION;
    default:
      return OTHER;
  }
}
