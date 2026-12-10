package ec.barriomarket.order;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Also scans the shared web components: correlation id filter and group authorization interceptor. */
@SpringBootApplication(scanBasePackages = {"ec.barriomarket.order", "ec.barriomarket.shared.web"})
public class OrderCommandServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(OrderCommandServiceApplication.class, args);
    }
}
