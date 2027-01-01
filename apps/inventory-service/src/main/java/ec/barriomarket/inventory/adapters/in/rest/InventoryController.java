package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.adapters.in.rest.dto.AdjustStockRequest;
import ec.barriomarket.inventory.adapters.in.rest.dto.InventoryResponse;
import ec.barriomarket.inventory.adapters.in.rest.dto.StockResponse;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.GetInventoryUseCase;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The stock of the store of the caller. The store always comes from the token, so nobody can name another one.
 * {@link AllowedGroups} on each endpoint is its RBAC rule (403).
 */
@RestController
@RequestMapping("/api/v1/inventory")
@Tag(name = "inventory", description = "Stock of a store")
@ApiResponse(responseCode = "400", description = "Invalid request, body or identity headers",
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
@ApiResponse(responseCode = "503", description = "The stock could not be read or changed in time; retry",
        headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "string")),
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
public class InventoryController {

    private final RequestDeadline deadline;
    private final GetInventoryUseCase getInventory;
    private final AdjustStockUseCase adjustStock;

    InventoryController(RequestDeadline deadline, GetInventoryUseCase getInventory, AdjustStockUseCase adjustStock) {
        this.deadline = deadline;
        this.getInventory = getInventory;
        this.adjustStock = adjustStock;
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "getInventory", summary = "Get the stock of the store",
            description = "Every product with stock registered in the store of the caller.")
    @AllowedGroups({Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "200", description = "The stock, by SKU")
    public InventoryResponse get(@Parameter(hidden = true) TenantId tenantId) {
        return InventoryResponse.of(deadline.answer(permit -> getInventory.inventoryOf(tenantId, permit)));
    }

    @PutMapping(path = "/{sku}", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "setAvailableStock", summary = "Set the units for sale of a product",
            description = """
                    Leaves that many units available, without touching the ones set aside for orders. Repeating the \
                    request gives the same result. The SKU is not compared with the catalog: a wrong one is stored \
                    and has no effect.

                    A 503 does not say if the change was stored. Read the stock again before changing it.""")
    @AllowedGroups(Group.TENANT_OWNER)
    @ApiResponse(responseCode = "200", description = "The product with its new stock")
    public StockResponse setAvailable(@Parameter(hidden = true) TenantId tenantId,
                                      @Parameter(description = "Product of the catalog of the store",
                                              example = "SKU-PAN-YUCA",
                                              schema = @Schema(minLength = 1, maxLength = Sku.MAX_LENGTH))
                                      @PathVariable String sku,
                                      @Valid @RequestBody AdjustStockRequest body) {
        Sku product = new Sku(sku);
        AvailableUnits available = new AvailableUnits(body.available());
        return StockResponse.of(deadline.answer(permit ->
                adjustStock.setAvailable(tenantId, product, available, permit)));
    }
}
