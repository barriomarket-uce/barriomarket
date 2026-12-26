import { DENIED_PATH, homeOf, type Role, ROLE_NAMES } from '../session/access';
import { ButtonLink, TextButton } from './button';
import { MessageScreen } from './message-screen';

/** SHR-08. The roles without a zone in this app (COURIER, GLOBAL_ADMIN) get no "Ir al inicio". */
export function DeniedScreen({ roles, onSignOut }: { roles: readonly Role[]; onSignOut: () => void }) {
  const home = homeOf(roles);
  const [role] = roles;
  return (
    <MessageScreen
      icon="lock"
      overline="Acceso denegado"
      title="No tienes acceso a esta sección"
      text={
        <>
          {role ? (
            <>
              Tu cuenta de <b>{ROLE_NAMES[role]}</b> no puede ver esta página.
            </>
          ) : (
            'Tu cuenta todavía no tiene un rol asignado.'
          )}
          {home === DENIED_PATH && ' Esta web es para clientes y comercios.'}
        </>
      }
    >
      {home !== DENIED_PATH && <ButtonLink href={home}>Ir al inicio</ButtonLink>}
      <TextButton onClick={onSignOut}>Cerrar sesión</TextButton>
    </MessageScreen>
  );
}
