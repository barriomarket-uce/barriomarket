package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.adapters.in.rest.dto.AdjustStockRequest;
import ec.barriomarket.inventory.adapters.in.rest.dto.AvailabilityResponse;
import ec.barriomarket.inventory.adapters.in.rest.dto.InventoryResponse;
import ec.barriomarket.inventory.adapters.in.rest.dto.SoldOutRequest;
import ec.barriomarket.inventory.adapters.in.rest.dto.StockResponse;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.GetInventoryUseCase;
import ec.barriomarket.inventory.ports.in.MarkSoldOutUseCase;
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

import java.util.OptionalInt;

/**
 * The stock of the store of the caller. The store always comes from the token, so nobody can name another one. Only a
 * customer, who has none, names a store: to read what is left of its products.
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
    private final MarkSoldOutUseCase markSoldOut;

    InventoryController(RequestDeadline deadline, GetInventoryUseCase getInventory, AdjustStockUseCase adjustStock,
                        MarkSoldOutUseCase markSoldOut) {
        this.deadline = deadline;
        this.getInventory = getInventory;
        this.adjustStock = adjustStock;
        this.markSoldOut = markSoldOut;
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
                    and has no effect. A product marked as sold out stays marked.

                    With expectedAvailable, two owners do not overwrite each other: the second one gets a 409.

                    A 503 does not say if the change was stored. Read the stock again before changing it.""")
    @AllowedGroups(Group.TENANT_OWNER)
    @ApiResponse(responseCode = "200", description = "The product with its new stock")
    @ApiResponse(responseCode = "409", description = "STOCK_CHANGED: the available units are not the expected ones. "
            + "Nothing was changed. The property available has the ones of now",
            content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
    public StockResponse setAvailable(@Parameter(hidden = true) TenantId tenantId,
                                      @Parameter(description = "Product of the catalog of the store",
                                              example = "SKU-PAN-YUCA",
                                              schema = @Schema(minLength = 1, maxLength = Sku.MAX_LENGTH))
                                      @PathVariable String sku,
                                      @Valid @RequestBody AdjustStockRequest body) {
        Sku product = new Sku(sku);
        AvailableUnits available = new AvailableUnits(body.available());
        OptionalInt expected = body.expectedAvailable() == null
                ? OptionalInt.empty() : OptionalInt.of(body.expectedAvailable());
        return StockResponse.of(deadline.answer(permit ->
                adjustStock.setAvailable(tenantId, product, available, expected, permit)));
    }

    @PutMapping(path = "/{sku}/sold-out", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "setSoldOut", summary = "Mark a product as sold out, or sell it again",
            description = """
                    Nobody can order a product that is marked. It keeps its units, and the orders that already have \
                    theirs do not change. Repeating the request gives the same result.

                    A 503 does not say if the change was stored. Read the stock again before changing it.""")
    @AllowedGroups({Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "200", description = "The product with its new mark")
    @ApiResponse(responseCode = "404", description = "STOCK_NOT_REGISTERED: the product has no stock in this store",
            content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
    public StockResponse setSoldOut(@Parameter(hidden = true) TenantId tenantId,
                                    @Parameter(description = "Product of the catalog of the store",
                                            example = "SKU-PAN-YUCA",
                                            schema = @Schema(minLength = 1, maxLength = Sku.MAX_LENGTH))
                                    @PathVariable String sku,
                                    @Valid @RequestBody SoldOutRequest body) {
        Sku product = new Sku(sku);
        return StockResponse.of(deadline.answer(permit ->
                markSoldOut.setSoldOut(tenantId, product, body.soldOut(), permit)));
    }

    /** The store is a text: a parameter of type TenantId is always the store of the token. */
    @GetMapping(path = "/stores/{storeId}/availability", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "getStoreAvailability", summary = "Get what is left of the products of a store",
            description = """
                    For customers. It only informs: the order decides with the stock of that moment. It does not say \
                    why a product is sold out. A store that does not exist has no products.""")
    @AllowedGroups(Group.CUSTOMER)
    @ApiResponse(responseCode = "200", description = "What is left of each product, by SKU")
    public AvailabilityResponse availability(@Parameter(description = "The tenantId of the store in the catalog",
                                                     schema = @Schema(type = "string", format = "uuid", maxLength = 36))
                                             @PathVariable String storeId) {
        TenantId store = TenantId.of(storeId);
        return AvailabilityResponse.of(deadline.answer(permit -> getInventory.inventoryOf(store, permit)));
    }
}
