# Implementation Plan: ERP Inventory System

## Overview

This implementation plan converts the ERP Inventory System design into actionable coding tasks. The system extends AutoTech Pro with comprehensive inventory management capabilities for administrators, including a financial dashboard, Excel import/export, and CRUD operations for products. The implementation uses JavaScript ES6 modules, SheetJS for Excel processing, and integrates with the existing Supabase backend.

**Key Technical Approach:**
- Create `inventory-excel.js` module (~1200 lines) with all ERP functionality
- Modify `index.html` to add SheetJS CDN, ERP modal structure, and edit product modal
- Enhance `auth.js` with role switching function for testing
- Extend `styles.css` with glassmorphism styles for ERP components
- Excel template generates 5 sample rows: 2 existing SKUs for testing updates, 3 new products for testing inserts

---

## Tasks

- [x] 1. Set up project structure and SheetJS integration
  - Add SheetJS v0.20.1 CDN to index.html `<head>` section
  - Create empty `inventory-excel.js` file with ES6 module structure
  - Add module imports: `supabaseClient`, `showToast`, `getProductById` from `app.js`
  - Add module imports: `currentUser`, `currentRole` from `auth.js`
  - Initialize state variables: `dashboardData`, `previewData`, `currentProducts`
  - Export public API functions (dashboard, Excel, CRUD)
  - _Requirements: 2.1, 5.1, 7.1_

- [x] 2. Implement HTML structure for ERP modal and edit modal
  - [x] 2.1 Add main ERP modal container to index.html
    - Create `#erp-modal` with fixed positioning and modal-backdrop class
    - Add modal header with title "Sistema ERP" and close button
    - Create tab navigation with 3 tabs: Dashboard, Importar Excel, Gestión de Productos
    - Add empty content containers: `#erp-tab-dashboard`, `#erp-tab-import`, `#erp-tab-inventory`
    - Wire tab switching to `switchERPTab()` function
    - _Requirements: 7.1, 7.2, 7.10_
  
  - [x] 2.2 Add edit product modal structure
    - Create `#modal-editar-producto` with hidden state
    - Add form `#form-editar-producto` with grid layout
    - Add hidden input `#edit-producto-id` for tracking edited product
    - Create input fields: nombre, numero_parte, categoria, marca_vehiculo, modelo_vehiculo, anos_compatible
    - Create input fields: stock, precio_compra, precio_venta, imagen_url, descripcion
    - Add margin display element `#edit-margen-display`
    - Add form action buttons: Cancel and "Guardar Cambios"
    - Wire inputs to `calcularMargenEdicion()` for real-time margin calculation
    - _Requirements: 3.6, 3.7, 4.1, 4.2_
  
  - [x] 2.3 Enhance existing new product form
    - Locate existing "Agregar Nueva Refacción" modal
    - Add `#nuevo-precio-compra` input field for wholesale price after retail price field
    - Add `#nuevo-margen-display` element below price fields
    - Wire `oninput` events to `calcularMargenNuevo()` function
    - Update form submit handler to call `guardarNuevaRefaccionERP()` instead of original function
    - _Requirements: 4.1, 4.2, 4.3_

- [x] 3. Implement dashboard component with financial metrics
  - [x] 3.1 Create loadDashboard() function
    - Verify role permissions (empleado or admin_refaccionaria only)
    - Fetch all active products from `productos` table WHERE `activo = true`
    - Fetch wholesale costs from `productos_costos` table
    - Build costosMap: `{ producto_id: precio_compra_mayorista }`
    - Calculate totalPiezas (unique product count)
    - Calculate stockTotal (sum of all stock units)
    - _Requirements: 1.1, 1.2, 1.8, 5.2, 5.5_
  
  - [x] 3.2 Calculate financial metrics
    - Calculate inversionAcumulada: sum(precio_compra × stock) for all products
    - Calculate valorComercial: sum(precio_venta × stock) for all products
    - Calculate margenUtilidad: valorComercial - inversionAcumulada
    - Calculate ROI percentage: (margenUtilidad / inversionAcumulada) × 100
    - Count piezasStockBajo: products where stock ≤ stock_minimo
    - Store all metrics in dashboardData object
    - _Requirements: 1.3, 1.4, 1.5, 1.6, 1.7_
  
  - [x] 3.3 Implement renderDashboard() function
    - Create HTML for 6 metric cards using grid layout
    - Card 1: Total Piezas with box icon (blue) and total stock units
    - Card 2: Inversión Acumulada with wallet icon (amber) and formatted currency
    - Card 3: Valor Comercial with tag icon (green) and formatted currency
    - Card 4: Margen de Utilidad with chart icon (purple) and formatted currency
    - Card 5: ROI percentage with trending-up icon and color-coded display
    - Card 6: Stock Bajo alerts with triangle icon (warning) and "Ver Detalles" button
    - Format currency values using MXN locale with 2 decimals
    - _Requirements: 1.9, 7.2, 7.4_
  
  - [x] 3.4 Implement verStockBajo() function
    - Filter currentProducts where stock ≤ stock_minimo
    - Render detailed list with product name, SKU, current stock, minimum threshold
    - Display in alert section within dashboard
    - Provide option to navigate to inventory management for editing
    - _Requirements: 1.10, 3.4_

- [x] 4. Implement Excel import component
  - [x] 4.1 Create descargarPlantillaExcel() function
    - Generate 5-row sample data array with all required columns
    - Row 1: SKU='BAL-001-CER' (existing product for testing UPDATE)
    - Row 2: SKU='BUJ-NGK-7092' (existing product for testing UPDATE)
    - Rows 3-5: New SKUs (NEW-PROD-001, NEW-PROD-002, NEW-PROD-003) for testing INSERT
    - Include columns: SKU, Nombre, Marca_Pieza, Categoria_ID, Marca_Vehiculo, Modelo_Vehiculo, Anos_Compatible, Cantidad, Precio_Compra_Mayorista, Precio_Venta_Publico, Imagen_URL, Descripcion
    - Convert array to worksheet using XLSX.utils.json_to_sheet()
    - Create workbook and append sheet named "Lote Mayorista"
    - Download file as "lote_mayorista_autotech.xlsx" using XLSX.writeFile()
    - _Requirements: 2.2, 2.3_
  
  - [x] 4.2 Create handleFileSelect() function
    - Get file from event.target.files[0]
    - Validate file type (.xlsx or .xls)
    - Create FileReader instance
    - Read file as ArrayBuffer
    - Parse with XLSX.read(data, {type: 'array'})
    - Extract first sheet and convert to JSON using XLSX.utils.sheet_to_json()
    - Call processExcelData() with parsed JSON
    - _Requirements: 2.4, 2.5, 8.5_
  
  - [x] 4.3 Create processExcelData() function
    - Fetch all existing products from `productos` table
    - Build productosMap: `{ SKU_UPPERCASE: product_data }`
    - Iterate through each Excel row
    - Normalize SKU (trim and uppercase)
    - Match against productosMap to detect existing products
    - Classify each row as es_nuevo (true/false)
    - Calculate stock_actual and stock_nuevo
    - Calculate margin: precio_venta - precio_compra
    - Store processed data in previewData array
    - Call renderPreview()
    - _Requirements: 2.6, 2.7, 2.8_
  
  - [x] 4.4 Create renderPreview() function
    - Calculate summary statistics: countNuevas, countActualizadas, totalInversion, totalMargen
    - Render summary card with 4 metrics
    - Render comparison table with columns: SKU, Nombre, Stock (old→new), Precio Compra, Precio Venta, Margen
    - Highlight NEW rows with green badge, UPDATE rows with blue badge
    - Show negative margins in red
    - Add action buttons: "Cancelar" and "Confirmar Importación"
    - _Requirements: 2.9, 7.4, 7.5, 7.6_
  
  - [x] 4.5 Create confirmarImportacion() function
    - Disable confirm button and show loading state
    - Iterate through previewData array
    - For NEW products: INSERT into `productos` table with all fields
    - For NEW products: INSERT into `productos_costos` table with producto_id and precio_compra
    - For UPDATE products: UPDATE `productos` table setting stock=stock_nuevo and precio=precio_venta
    - For UPDATE products: UPSERT `productos_costos` table with onConflict='producto_id'
    - For each operation: INSERT into `movimientos_inventario` with tipo='entrada_compra'
    - After all operations: INSERT into `lotes_importacion_excel` with batch summary
    - Show success toast with statistics
    - Reload dashboard, inventory table, and public catalog
    - _Requirements: 2.10, 2.11, 2.12, 2.13, 2.14, 2.15, 6.1, 6.2, 6.3, 6.4_
  
  - [x] 4.6 Create cancelarImportacion() function
    - Clear previewData array
    - Hide preview section
    - Reset file input element
    - Show info toast "Importación cancelada"
    - _Requirements: 8.10_

- [x] 5. Implement product CRUD operations
  - [x] 5.1 Create loadInventoryTable() function
    - Fetch all products from `productos` table (including inactive for audit) ordered by id DESC
    - Fetch all wholesale costs from `productos_costos` table
    - Build costosMap: `{ producto_id: precio_compra_mayorista }`
    - Merge products with costs: add precio_compra field to each product
    - Store merged data in currentProducts array
    - Call renderInventoryTable()
    - _Requirements: 3.1, 3.2, 3.3, 6.1, 6.2_
  
  - [x] 5.2 Create renderInventoryTable() function
    - Get search term from `#inventory-search` input
    - Filter currentProducts by nombre, numero_parte, or marca_vehiculo (case-insensitive)
    - Render table with columns: Image, Nombre, SKU, Stock, Precio Compra, Precio Venta, Margen, Acciones
    - Calculate margin: precio - precio_compra
    - Highlight stock in orange if stock ≤ stock_minimo with warning icon
    - Show positive margins in purple, negative in red
    - Add Edit and Delete buttons with icons
    - Apply responsive horizontal scroll on mobile
    - _Requirements: 3.2, 3.3, 3.4, 7.10_
  
  - [x] 5.3 Create buscarInventario() function
    - Get search input value
    - Call renderInventoryTable() to re-render with filter
    - Debounce if needed for performance
    - _Requirements: 3.5_
  
  - [x] 5.4 Create editarProducto() function
    - Find product in currentProducts by productId
    - Populate all edit form fields with current product data
    - Set `#edit-producto-id` hidden field
    - Fill inputs: nombre, numero_parte, categoria_id, marca_vehiculo, modelo_vehiculo, anos_compatible, stock, precio_compra, precio_venta, imagen_url, descripcion
    - Call calcularMargenEdicion() to show current margin
    - Remove 'hidden' class from `#modal-editar-producto`
    - _Requirements: 3.6, 3.7_
  
  - [x] 5.5 Create calcularMargenEdicion() function
    - Get values from `#edit-precio-compra` and `#edit-precio-venta`
    - Calculate margen: precioVenta - precioCompra
    - Calculate percentage: (margen / precioCompra) × 100
    - Update `#edit-margen-display` with formatted values
    - Apply purple color for positive margins, red for negative
    - _Requirements: 3.8, 4.3, 4.4_
  
  - [x] 5.6 Create guardarEdicionProducto() function
    - Get productId from `#edit-producto-id` hidden field
    - Gather all form values into datosActualizados object
    - Validate required fields (nombre, numero_parte, categoria_id, precio, stock)
    - UPDATE `productos` table with datosActualizados WHERE id=productId
    - Get precio_compra value
    - UPSERT `productos_costos` table with producto_id and precio_compra_mayorista
    - Show success toast "Producto actualizado"
    - Close edit modal
    - Reload inventory table, dashboard, and public catalog
    - _Requirements: 3.9, 3.12, 4.5, 4.6, 4.9, 6.2, 6.7_
  
  - [x] 5.7 Create eliminarProducto() function
    - Show confirmation dialog with product name
    - If canceled, return early
    - UPDATE `productos` table SET activo=false WHERE id=productId (soft delete)
    - Show success toast "Producto eliminado"
    - Reload inventory table and dashboard
    - _Requirements: 3.10, 3.11, 3.12, 6.8_

- [x] 6. Implement enhanced product creation with wholesale pricing
  - [x] 6.1 Create calcularMargenNuevo() function
    - Get values from `#nuevo-precio-compra` and `#nuevo-precio` (retail price)
    - Calculate margen: precioVenta - precioCompra
    - Calculate percentage: (margen / precioCompra) × 100
    - Update `#nuevo-margen-display` with formatted values
    - Apply purple color for positive margins, red for negative
    - Handle edge case when precioCompra is 0
    - _Requirements: 4.3, 4.4, 4.8_
  
  - [x] 6.2 Create guardarNuevaRefaccionERP() function
    - Gather all form values from new product modal
    - Validate required fields: nombre, numero_parte, categoria_id, marca_vehiculo, precio, stock
    - INSERT into `productos` table with all attributes (default activo=true)
    - Get returned producto_id from INSERT result
    - Get precio_compra value (default to 0 if empty)
    - INSERT into `productos_costos` table with producto_id and precio_compra_mayorista
    - Show success toast "Nueva refacción agregada"
    - Clear form fields
    - Close modal
    - Reload inventory table, dashboard, and public catalog
    - Handle errors: show specific error message in red toast
    - _Requirements: 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 6.1, 6.2, 8.8_

- [x] 7. Implement role-based access control and auth integration
  - [x] 7.1 Add cambiarRolTemporal() function to auth.js
    - Check if currentUser exists, show warning if not logged in
    - Accept nuevoRol parameter
    - Update currentRole variable with new role
    - Call updateNavUI() with new role
    - Call updateAdminPanel() with new role
    - Show info toast "Rol temporalmente cambiado a: {nuevoRol}"
    - If new role is empleado or admin_refaccionaria, reload ERP dashboard after 500ms
    - Log to console with [Auth] prefix and test emoji
    - Export function for global access
    - _Requirements: 5.7, 5.8_
  
  - [x] 7.2 Modify updateAdminPanel() in auth.js
    - Get reference to `#admin-panel` element
    - Check if role is 'empleado' or 'admin_refaccionaria'
    - If authorized: remove 'hidden' class from panel
    - If authorized: auto-load ERP dashboard if window.ERPModule exists
    - If unauthorized: add 'hidden' class to panel
    - _Requirements: 5.2, 5.3, 5.6_
  
  - [x] 7.3 Add permission checks in all ERP functions
    - In loadDashboard(): verify role before proceeding
    - In loadInventoryTable(): verify role before proceeding
    - In confirmarImportacion(): verify role before proceeding
    - Show warning toast "No tienes permisos para acceder al ERP" if unauthorized
    - Log warning to console with [ERP] prefix
    - Return early without executing operation
    - _Requirements: 5.4, 5.5, 8.3_

- [x] 8. Add glassmorphism styles for ERP components
  - [x] 8.1 Add ERP modal styles to styles.css
    - Style `.modal-backdrop`: fixed positioning, backdrop blur, dark overlay
    - Style `.modal-panel`: glassmorphism background (rgba(18,18,18,0.95)), backdrop-filter blur(40px)
    - Add border: 1px solid rgba(255,255,255,0.1)
    - Add box-shadow: 0 25px 50px rgba(0,0,0,0.8)
    - Style `.btn-close`: hover effects, transition
    - _Requirements: 7.1, 7.7_
  
  - [x] 8.2 Add metric card styles
    - Style `.metric-card`: glass background rgba(255,255,255,0.03), blur(20px)
    - Add border: 1px solid rgba(255,255,255,0.07)
    - Add padding, rounded corners (12px)
    - Add hover effect: border-color rgba(249,115,22,0.3)
    - Add hover shadow: 0 10px 30px rgba(0,0,0,0.5)
    - Add transition: all 0.3s ease-out
    - Style metric icons with colored backgrounds (blue, amber, green, purple)
    - _Requirements: 7.1, 7.2, 7.8_
  
  - [x] 8.3 Add ERP tab navigation styles
    - Style `.erp-tab`: padding 12px 20px, rounded 12px
    - Background: rgba(255,255,255,0.04), border rgba(255,255,255,0.08)
    - Add transition: all 0.25s ease-out
    - Style `.erp-tab.active`: orange gradient background
    - Active shadow: 0 4px 15px rgba(249,115,22,0.3)
    - Add cursor pointer and hover effects
    - _Requirements: 7.1, 7.7, 7.8_
  
  - [x] 8.4 Add table and form styles
    - Style `.search-input`: dark glass background, border, focus effects
    - Style `.select-control`: consistent with search input
    - Style `.input-wrapper`: label and input grouping
    - Style `.input-label`: small uppercase label (10px, zinc-500)
    - Add table styles: dark theme with zinc palette
    - Style table rows with hover effects and transitions
    - Add responsive horizontal scroll wrapper
    - _Requirements: 7.3, 7.7, 7.10_

- [x] 9. Wire up ERP module to application
  - [x] 9.1 Import and initialize inventory-excel.js module
    - Add script tag with type="module" to index.html
    - Import all exported functions from inventory-excel.js
    - Expose module on window object as `window.ERPModule` for onclick handlers
    - _Requirements: 6.5_
  
  - [x] 9.2 Add ERP modal trigger to admin panel
    - Locate existing `#admin-panel` in index.html
    - Add button "Gestionar Inventario (ERP)" with icon
    - Wire onclick to open ERP modal (remove 'hidden' class)
    - Add test button "Cambiar Rol" wired to auth.cambiarRolTemporal()
    - _Requirements: 5.2_
  
  - [x] 9.3 Add tab switching function
    - Create switchERPTab(tabName) function in inventory-excel.js
    - Hide all tab content containers
    - Show selected tab content
    - Update active state on tab buttons
    - Load data for selected tab if not already loaded
    - _Requirements: 7.1_
  
  - [x] 9.4 Add close modal function
    - Create cerrarModal() function in inventory-excel.js
    - Add 'hidden' class to `#erp-modal`
    - Clear any preview or form data
    - Reset active tab to Dashboard
    - _Requirements: 7.1_

- [x] 10. Implement error handling and loading states
  - [x] 10.1 Add try-catch blocks to all async functions
    - Wrap database queries in try-catch
    - Log errors to console with [ERP] prefix and emoji indicators
    - Show user-friendly error toasts with specific messages
    - Handle network failures: suggest checking internet connection
    - _Requirements: 8.3, 8.4, 8.9_
  
  - [x] 10.2 Add loading states for long operations
    - Disable confirm button during Excel import with loading spinner
    - Show "Cargando..." text in dashboard while fetching data
    - Disable save button in edit modal during update
    - Add Font Awesome spinner icons (fa-spinner fa-spin)
    - Re-enable buttons and hide spinners on completion or error
    - _Requirements: 7.9, 8.2_
  
  - [x] 10.3 Add validation for Excel imports
    - Check if file is selected before processing
    - Validate file extension (.xlsx or .xls)
    - Check if Excel has required columns
    - Validate numeric fields (Cantidad, Precio_Compra, Precio_Venta)
    - Show warning toast if validation fails
    - Offer template download if format is invalid
    - _Requirements: 8.5, 8.6_
  
  - [x] 10.4 Add success logging and feedback
    - Log successful operations with green checkmark emoji
    - Include summary statistics in console logs
    - Show success toasts with operation details
    - Display count of affected records
    - _Requirements: 8.10, 7.5_

- [x] 11. Final integration and testing checkpoint
  - Verify all ERP functions are accessible from admin panel
  - Test role switching: cliente → empleado → admin_refaccionaria
  - Test dashboard loads with correct metrics from database
  - Test Excel template downloads with 5 sample rows (2 existing, 3 new SKUs)
  - Test Excel import: NEW inserts and UPDATE operations work correctly
  - Test product editing: changes persist and refresh all views
  - Test product deletion: soft delete sets activo=false
  - Test new product creation with wholesale pricing
  - Verify all modals open and close correctly
  - Verify real-time margin calculators work in edit and new product forms
  - Test search filter in inventory table
  - Test responsive layout on mobile viewport
  - Verify glassmorphism styles render correctly
  - Check console for errors (should be clean)
  - Verify all toasts show appropriate messages
  - Ensure all tests pass, ask the user if questions arise
  - _Requirements: All requirements validation_

---

## Notes

- Tasks are sequenced to build incrementally: structure → dashboard → import → CRUD → auth → styling → integration
- Each task references specific requirements for traceability
- The Excel template MUST include exactly 5 rows: 2 with existing SKUs (BAL-001-CER, BUJ-NGK-7092) for UPDATE testing, and 3 with new SKUs for INSERT testing
- All database operations use Supabase client methods (no raw SQL)
- Margin calculation is critical: appears in dashboard, import preview, edit modal, and new product form
- Role-based access must be enforced at function level, not just UI visibility
- Soft delete pattern preserves data integrity (activo flag instead of DELETE)
- All currency formatting uses MXN locale with 2 decimal places
- Console logging uses consistent [ERP] prefix with emoji indicators for debugging
- Loading states prevent duplicate submissions during async operations
- Final checkpoint validates complete feature integration before delivery

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2.1"] },
    { "id": 1, "tasks": ["2.2", "2.3", "8.1"] },
    { "id": 2, "tasks": ["3.1", "8.2"] },
    { "id": 3, "tasks": ["3.2", "3.3", "4.1", "8.3"] },
    { "id": 4, "tasks": ["3.4", "4.2", "8.4"] },
    { "id": 5, "tasks": ["4.3", "5.1"] },
    { "id": 6, "tasks": ["4.4", "5.2"] },
    { "id": 7, "tasks": ["4.5", "4.6", "5.3", "5.4"] },
    { "id": 8, "tasks": ["5.5", "5.6", "5.7", "6.1"] },
    { "id": 9, "tasks": ["6.2", "7.1"] },
    { "id": 10, "tasks": ["7.2", "7.3", "9.1"] },
    { "id": 11, "tasks": ["9.2", "9.3", "9.4"] },
    { "id": 12, "tasks": ["10.1", "10.2", "10.3", "10.4"] },
    { "id": 13, "tasks": ["11"] }
  ]
}
```
