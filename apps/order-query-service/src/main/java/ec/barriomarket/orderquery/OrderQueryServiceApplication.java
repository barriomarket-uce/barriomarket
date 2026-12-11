package ec.barriomarket.orderquery;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Also scans the shared web components: correlation id filter and group authorization interceptor. */
@SpringBootApplication(scanBasePackages = {"ec.barriomarket.orderquery", "ec.barriomarket.shared.web"})
public class OrderQueryServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(OrderQueryServiceApplication.class, args);
    }
}
