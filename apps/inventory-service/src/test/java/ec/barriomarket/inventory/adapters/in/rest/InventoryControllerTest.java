package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.domain.exception.StockChangedException;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.GetInventoryUseCase;
import ec.barriomarket.inventory.ports.in.MarkSoldOutUseCase;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.CannotCreateTransactionException;

import java.time.Instant;
import java.util.List;
import java.util.OptionalInt;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(InventoryController.class)
@Import(RequestDeadline.class)
class InventoryControllerTest {

    private static final TenantId TENANT = new TenantId(UUID.randomUUID());
    private static final StockLevel BREAD = new StockLevel(new Sku("SKU-PAN"), 12, 2, false,
            Instant.parse("2026-12-30T12:00:00Z"));

    @Autowired
    private MockMvc mvc;
    @MockitoBean
    private GetInventoryUseCase getInventory;
    @MockitoBean
    private AdjustStockUseCase adjustStock;
    @MockitoBean
    private MarkSoldOutUseCase markSoldOut;

    private static MockHttpServletRequestBuilder as(String group, MockHttpServletRequestBuilder request) {
        return request.header("X-Tenant-Id", TENANT.toString()).header("X-User-Id", "user-sub")
                .header("X-User-Groups", group);
    }

    private static MockHttpServletRequestBuilder adjust(String sku, String body) {
        return put("/api/v1/inventory/{sku}", sku).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF"})
    void theMerchantReadsTheStockOfTheirStore(String group) throws Exception {
        when(getInventory.inventoryOf(eq(TENANT), any())).thenReturn(List.of(BREAD));

        mvc.perform(as(group, get("/api/v1/inventory")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].sku").value("SKU-PAN"))
                .andExpect(jsonPath("$.items[0].onHand").value(12))
                .andExpect(jsonPath("$.items[0].reserved").value(2))
                .andExpect(jsonPath("$.items[0].available").value(10))
                .andExpect(jsonPath("$.items[0].updatedAt").value("2026-12-30T12:00:00Z"));
    }

    @Test
    void theOwnerSetsTheAvailableUnits() throws Exception {
        when(adjustStock.setAvailable(eq(TENANT), eq(new Sku("SKU-PAN")), eq(new AvailableUnits(10)),
                eq(OptionalInt.empty()), any())).thenReturn(BREAD);

        mvc.perform(as("TENANT_OWNER", adjust("SKU-PAN", "{\"available\": 10}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(10))
                .andExpect(jsonPath("$.onHand").value(12));
    }

    @Test
    void aChangeOfOtherUnitsThanTheExpectedOnesIsRefused() throws Exception {
        when(adjustStock.setAvailable(eq(TENANT), eq(new Sku("SKU-PAN")), eq(new AvailableUnits(10)),
                eq(OptionalInt.of(12)), any())).thenThrow(new StockChangedException(new Sku("SKU-PAN"), 8));

        mvc.perform(as("TENANT_OWNER", adjust("SKU-PAN", "{\"available\": 10, \"expectedAvailable\": 12}")))
                .andExpect(status().isConflict())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.code").value("STOCK_CHANGED"))
                .andExpect(jsonPath("$.available").value(8));
    }

    private static MockHttpServletRequestBuilder mark(String body) {
        return put("/api/v1/inventory/SKU-PAN/sold-out").contentType(MediaType.APPLICATION_JSON).content(body);
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF"})
    void theOwnerAndTheStaffMark(String group) throws Exception {
        when(markSoldOut.setSoldOut(eq(TENANT), eq(new Sku("SKU-PAN")), eq(true), any()))
                .thenReturn(new StockLevel(new Sku("SKU-PAN"), 12, 2, true, BREAD.updatedAt()));

        mvc.perform(as(group, mark("{\"soldOut\": true}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.soldOut").value(true))
                .andExpect(jsonPath("$.available").value(10));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "COURIER", "GLOBAL_ADMIN"})
    void nobodyElseMarks(String group) throws Exception {
        mvc.perform(as(group, mark("{}"))).andExpect(status().isForbidden());
        verifyNoInteractions(markSoldOut);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"soldOut\": null}", "{\"soldOut\": \"many\"}", "not json"})
    void theMarkIsYesOrNo(String body) throws Exception {
        mvc.perform(as("TENANT_STAFF", mark(body)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(markSoldOut);
    }

    /** A customer has no store, so the one of the path is the one that is read. */
    @Test
    void aCustomerReadsWhatIsLeftInAnyStore() throws Exception {
        when(getInventory.inventoryOf(eq(TENANT), any())).thenReturn(List.of(BREAD));

        mvc.perform(get("/api/v1/inventory/stores/{store}/availability", TENANT).header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].sku").value("SKU-PAN"))
                .andExpect(jsonPath("$.items[0].length()").value(1));
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF", "COURIER", "GLOBAL_ADMIN", ""})
    void onlyACustomerNamesAStore(String group) throws Exception {
        mvc.perform(as(group, get("/api/v1/inventory/stores/{store}/availability", UUID.randomUUID())))
                .andExpect(status().isForbidden());
        verifyNoInteractions(getInventory);
    }

    @Test
    void theStoreOfACustomerIsAnId() throws Exception {
        mvc.perform(get("/api/v1/inventory/stores/la-espiga/availability").header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(getInventory);
    }

    /** Also with an invalid body: the group is checked first. */
    @ParameterizedTest
    @ValueSource(strings = {"TENANT_STAFF", "CUSTOMER", "COURIER", "GLOBAL_ADMIN"})
    void onlyTheOwnerAdjusts(String group) throws Exception {
        mvc.perform(as(group, adjust("SKU-PAN", "{}")))
                .andExpect(status().isForbidden())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.allowedGroups[0]").value("TENANT_OWNER"));
        verifyNoInteractions(adjustStock);
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "COURIER", "GLOBAL_ADMIN", ""})
    void nobodyElseReads(String group) throws Exception {
        mvc.perform(as(group, get("/api/v1/inventory"))).andExpect(status().isForbidden());
        verifyNoInteractions(getInventory);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"available\": -1}", "{\"available\": 10000}", "{\"available\": null}", "{}",
            "{\"available\": 1.5}", "{\"available\": 1, \"expectedAvailable\": -1}",
            "{\"available\": 1, \"expectedAvailable\": 1.5}", "{\"available\": \"many\"}", "{\"available\": 99999999999}", "not json", ""})
    void theUnitsHaveLimits(String body) throws Exception {
        mvc.perform(as("TENANT_OWNER", adjust("SKU-PAN", body)))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(adjustStock);
    }

    @ParameterizedTest
    @ValueSource(strings = {"12345678901234567890123456789012345678901234567890123456789012345", "SKU\tA", " "})
    void theSkuHasLimits(String sku) throws Exception {
        mvc.perform(as("TENANT_OWNER", adjust(sku, "{\"available\": 1}")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(adjustStock);
    }

    @Test
    void theStoreComesFromTheToken() throws Exception {
        mvc.perform(get("/api/v1/inventory").header("X-User-Groups", "TENANT_OWNER"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Missing request context"));
        mvc.perform(get("/api/v1/inventory").header("X-User-Groups", "TENANT_OWNER").header("X-Tenant-Id", "tenant-1"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(getInventory);
    }

    @Test
    void withoutADatabaseItAsksToRetry() throws Exception {
        when(getInventory.inventoryOf(any(), any())).thenThrow(new CannotCreateTransactionException("no connection"));

        mvc.perform(as("TENANT_OWNER", get("/api/v1/inventory")))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "2"))
                .andExpect(jsonPath("$.code").value("INVENTORY_UNAVAILABLE"));
    }

    @Test
    void aBrokenConstraintIsNotATemporaryError() {
        when(getInventory.inventoryOf(any(), any())).thenThrow(new DataIntegrityViolationException("stock_reserved_within_on_hand"));

        assertThatThrownBy(() -> mvc.perform(as("TENANT_OWNER", get("/api/v1/inventory"))))
                .hasCauseInstanceOf(DataIntegrityViolationException.class);
    }
}
