package ec.barriomarket.payment;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Also scans the shared web components: correlation id filter and group authorization interceptor. */
@SpringBootApplication(scanBasePackages = {"ec.barriomarket.payment", "ec.barriomarket.shared.web"})
public class PaymentServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(PaymentServiceApplication.class, args);
    }
}
