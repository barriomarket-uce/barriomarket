package ec.barriomarket.tenant;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Also scans the shared web components: correlation id filter and group authorization interceptor. */
@SpringBootApplication(scanBasePackages = {"ec.barriomarket.tenant", "ec.barriomarket.shared.web"})
public class AuthTenantServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(AuthTenantServiceApplication.class, args);
    }
}
