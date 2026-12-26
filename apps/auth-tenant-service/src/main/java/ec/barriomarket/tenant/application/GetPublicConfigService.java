package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.model.PublicClientConfig;
import ec.barriomarket.tenant.ports.in.GetPublicConfigUseCase;

import java.util.Objects;

/** The configuration is fixed for the life of the process. */
public class GetPublicConfigService implements GetPublicConfigUseCase {

    private final PublicClientConfig config;

    public GetPublicConfigService(PublicClientConfig config) {
        this.config = Objects.requireNonNull(config);
    }

    @Override
    public PublicClientConfig get() {
        return config;
    }
}
