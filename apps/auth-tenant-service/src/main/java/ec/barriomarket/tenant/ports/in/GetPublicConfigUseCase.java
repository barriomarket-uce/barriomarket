package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.PublicClientConfig;

public interface GetPublicConfigUseCase {

    /** The configuration that a client application reads before anybody signs in. */
    PublicClientConfig get();
}
