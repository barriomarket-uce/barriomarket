package ec.barriomarket.inventory;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Also scans the shared web components: correlation id filter and group authorization interceptor. */
@SpringBootApplication(scanBasePackages = {"ec.barriomarket.inventory", "ec.barriomarket.shared.web"})
public class InventoryServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(InventoryServiceApplication.class, args);
    }
}
