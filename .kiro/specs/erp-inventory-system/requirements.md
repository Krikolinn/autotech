# Requirements Document

## Introduction

### Feature Overview

**Feature Name:** ERP Inventory Management System  
**Feature Type:** Administrative Feature  
**Priority:** High  
**Target Users:** Store Employees, Administrators, Refaccionaria Managers

### Business Context

AutoTech Pro is a marketplace for automotive parts with existing functionality for product catalog, shopping cart, user profiles, and vehicle garage. The system currently lacks inventory management tools for store administrators. This feature adds a comprehensive ERP system allowing administrators to:

- View real-time financial metrics (inventory value, margins, ROI)
- Import bulk inventory updates via Excel files
- Perform CRUD operations on individual products
- Track purchase costs separate from public pricing
- Monitor stock levels and receive low-stock alerts

The ERP system must integrate seamlessly with the existing Supabase backend and maintain the application's glassmorphism UI aesthetic.

---

## Requirements

### Requirement 1: Dashboard Financial Metrics

**User Story:** As a store administrator, I want to see comprehensive financial metrics about my inventory, so that I can make informed business decisions.

#### Acceptance Criteria

1.1. WHEN an administrator accesses the ERP dashboard THEN the system SHALL display total unique products count

1.2. WHEN the dashboard loads THEN the system SHALL calculate and display total stock units across all products

1.3. WHEN displaying investment metrics THEN the system SHALL sum wholesale costs multiplied by current stock for each product

1.4. WHEN showing commercial value THEN the system SHALL calculate total potential revenue (retail price × stock) for all products

1.5. WHEN calculating profit margin THEN the system SHALL compute the difference between commercial value and investment cost

1.6. WHEN displaying ROI THEN the system SHALL calculate percentage return as (margin / investment) × 100

1.7. WHEN evaluating stock alerts THEN the system SHALL count products where current stock is less than or equal to stock_minimo threshold

1.8. WHEN metrics are displayed THEN the system SHALL fetch data from both `productos` and `productos_costos` tables via Supabase client

1.9. WHEN database queries complete THEN the system SHALL render 6 metric cards with appropriate icons, colors, and formatted currency values

1.10. WHEN low stock products exist THEN the system SHALL provide an interactive button to view detailed list of affected products

---

## Requirement 2: Excel Import with SheetJS

**User Story:** As a store administrator, I want to import bulk inventory updates from Excel files, so that I can efficiently manage large inventory changes from suppliers.

#### Acceptance Criteria

2.1. WHEN the ERP modal loads THEN the system SHALL include SheetJS library (v0.20.1) via CDN

2.2. WHEN administrator clicks download template button THEN the system SHALL generate an Excel file with 5 sample rows demonstrating expected format

2.3. WHEN generating template THEN the system SHALL include columns: SKU, Nombre, Marca_Pieza, Categoria_ID, Marca_Vehiculo, Modelo_Vehiculo, Anos_Compatible, Cantidad, Precio_Compra_Mayorista, Precio_Venta_Publico, Imagen_URL, Descripcion

2.4. WHEN administrator selects an Excel file THEN the system SHALL read the file using SheetJS FileReader API

2.5. WHEN file is parsed THEN the system SHALL convert Excel sheet to JSON array format

2.6. WHEN processing Excel data THEN the system SHALL fetch existing products from Supabase to identify matches by SKU

2.7. WHEN matching SKUs THEN the system SHALL classify each row as either "NEW" or "UPDATE" operation

2.8. WHEN preview is ready THEN the system SHALL display summary showing count of new products, updates, total investment, and potential profit

2.9. WHEN rendering preview table THEN the system SHALL show SKU, name, stock changes (old → new for updates), purchase price, sale price, and margin per product

2.10. WHEN user confirms import THEN the system SHALL execute INSERT for new products and UPDATE for existing products using Supabase upsert patterns

2.11. WHEN inserting new products THEN the system SHALL create records in both `productos` and `productos_costos` tables

2.12. WHEN updating existing products THEN the system SHALL modify stock, retail price, and associated wholesale cost in `productos_costos`

2.13. WHEN import completes THEN the system SHALL log each operation in `movimientos_inventario` table with type 'entrada_compra'

2.14. WHEN import finishes THEN the system SHALL create summary record in `lotes_importacion_excel` table tracking filename, user, counts, and total investment

2.15. WHEN import succeeds THEN the system SHALL refresh dashboard metrics, inventory table, and public catalog automatically

---

## Requirement 3: Product CRUD Operations

**User Story:** As a store administrator, I want to view, edit, and delete individual products, so that I can maintain accurate inventory records.

#### Acceptance Criteria

3.1. WHEN accessing inventory management tab THEN the system SHALL display a searchable table of all products ordered by ID descending

3.2. WHEN rendering inventory table THEN the system SHALL show product image, name, SKU, current stock, wholesale price, retail price, and calculated margin

3.3. WHEN calculating margin THEN the system SHALL fetch wholesale costs from `productos_costos` table and compute (retail_price - wholesale_price)

3.4. WHEN displaying stock levels THEN the system SHALL highlight products in orange where stock ≤ stock_minimo and show warning icon

3.5. WHEN user types in search field THEN the system SHALL filter products by name, SKU, or vehicle brand in real-time

3.6. WHEN user clicks edit button THEN the system SHALL open modal with form preloaded with current product data

3.7. WHEN edit form loads THEN the system SHALL populate all fields including nombre, numero_parte, categoria_id, marca_vehiculo, modelo_vehiculo, anos_compatible, stock, wholesale price, retail price, imagen_url, descripcion

3.8. WHEN prices change in edit form THEN the system SHALL calculate and display margin and percentage profit in real-time

3.9. WHEN user saves edits THEN the system SHALL UPDATE product in `productos` table and UPSERT wholesale cost in `productos_costos`

3.10. WHEN user clicks delete button THEN the system SHALL prompt for confirmation with product name

3.11. WHEN delete is confirmed THEN the system SHALL perform soft delete by setting `activo = false` rather than removing record

3.12. WHEN CRUD operation completes THEN the system SHALL reload inventory table, dashboard metrics, and public catalog

---

## Requirement 4: Enhanced Product Creation

**User Story:** As a store administrator, I want to create new products with both retail and wholesale pricing, so that I can track complete cost information.

#### Acceptance Criteria

4.1. WHEN opening the new product modal THEN the system SHALL display form fields for all product attributes

4.2. WHEN form includes pricing fields THEN the system SHALL provide separate inputs for wholesale cost (Precio_Compra) and retail price (Precio_Venta)

4.3. WHEN either price field changes THEN the system SHALL calculate and display margin amount and percentage in real-time

4.4. WHEN margin is calculated THEN the system SHALL show positive margins in purple and negative margins in red

4.5. WHEN user submits new product form THEN the system SHALL validate required fields (nombre, numero_parte, categoria_id, marca_vehiculo, precio, stock)

4.6. WHEN validation passes THEN the system SHALL INSERT new record in `productos` table with all attributes

4.7. WHEN product is created THEN the system SHALL INSERT wholesale cost in `productos_costos` table linked by producto_id

4.8. WHEN wholesale price is zero THEN the system SHALL still create `productos_costos` record with precio_compra_mayorista = 0

4.9. WHEN creation succeeds THEN the system SHALL display success toast, clear form, close modal, and refresh all views

4.10. WHEN creation fails THEN the system SHALL display error message with specific database error details

---

## Requirement 5: Role-Based Access Control

**User Story:** As a system user, I want ERP features to be accessible only to authorized roles, so that inventory management is secure.

#### Acceptance Criteria

5.1. WHEN user authentication loads THEN the system SHALL track currentRole from auth.js module (cliente, empleado, admin_refaccionaria, superadmin)

5.2. WHEN currentRole is 'empleado' or 'admin_refaccionaria' THEN the system SHALL display admin panel and ERP controls

5.3. WHEN currentRole is 'cliente' or null THEN the system SHALL hide all ERP-related UI components

5.4. WHEN unauthorized user attempts to access ERP functions THEN the system SHALL display warning toast and prevent operation

5.5. WHEN ERP modal opens THEN the system SHALL verify role permissions before loading dashboard data

5.6. WHEN role changes (login/logout) THEN the system SHALL update UI visibility and reload ERP data if applicable

5.7. WHEN development mode is active THEN the system SHALL provide a "Change Role" button in user profile for testing purposes

5.8. WHEN temporary role change is triggered THEN the system SHALL update currentRole variable, refresh nav UI, and reload ERP dashboard

---

## Requirement 6: Database Schema Integration

**User Story:** As a backend system, I want to correctly interact with the existing Supabase schema, so that data integrity is maintained.

#### Acceptance Criteria

6.1. WHEN querying products THEN the system SHALL use `productos` table with columns: id, numero_parte (SKU), nombre, categoria_id, marca_vehiculo, modelo_vehiculo, anos_compatible, modelo_ano, precio (retail), stock, imagen_url, descripcion, activo

6.2. WHEN accessing wholesale costs THEN the system SHALL query `productos_costos` table with producto_id foreign key, precio_compra_mayorista, proveedor, fecha_compra

6.3. WHEN logging inventory movements THEN the system SHALL INSERT into `movimientos_inventario` with producto_id, tipo_movimiento, cantidad, precio_unitario, usuario_id, notas

6.4. WHEN tracking import batches THEN the system SHALL use `lotes_importacion_excel` with nombre_archivo, usuario_id, piezas_nuevas, piezas_actualizadas, inversion_total

6.5. WHEN inserting products THEN the system SHALL respect UNIQUE constraint on numero_parte to detect duplicates

6.6. WHEN syncing product data THEN the system SHALL rely on database trigger `trg_sync_productos` to maintain consistency between stock/stock_actual and precio/precio_venta_publico columns

6.7. WHEN querying financial data THEN the system SHALL JOIN `productos` and `productos_costos` tables to combine retail and wholesale information

6.8. WHEN performing soft deletes THEN the system SHALL set `activo = false` to preserve historical data

---

## Requirement 7: UI/UX Consistency

**User Story:** As a user, I want the ERP interface to match the existing application design, so that the experience is cohesive.

#### Acceptance Criteria

7.1. WHEN ERP modal renders THEN the system SHALL use glass-card styling with glassmorphism effects (backdrop-blur, rgba backgrounds)

7.2. WHEN displaying metrics THEN the system SHALL use consistent icon library (Font Awesome 6.4) with color-coded backgrounds

7.3. WHEN rendering tables THEN the system SHALL apply dark theme with zinc color palette and orange accent colors

7.4. WHEN showing currency values THEN the system SHALL format as MXN locale with 2 decimal places using toLocaleString

7.5. WHEN displaying success operations THEN the system SHALL use toast notifications with green color and check icons

7.6. WHEN showing errors THEN the system SHALL use red-colored toasts with error icons and detailed messages

7.7. WHEN rendering buttons THEN the system SHALL maintain existing btn-primary (orange gradient) and btn-secondary (glass) styles

7.8. WHEN user hovers interactive elements THEN the system SHALL show smooth transitions (0.3s ease-out) with border color changes

7.9. WHEN loading states occur THEN the system SHALL display Font Awesome spinner icons with appropriate loading messages

7.10. WHEN mobile viewport is detected THEN the system SHALL adapt table layouts with horizontal scroll and stacked content

---

## Requirement 8: Performance and Error Handling

**User Story:** As a system administrator, I want reliable performance and clear error messages, so that I can troubleshoot issues effectively.

#### Acceptance Criteria

8.1. WHEN loading dashboard THEN the system SHALL complete database queries within 2 seconds under normal conditions

8.2. WHEN importing large Excel files (>100 rows) THEN the system SHALL process without blocking UI thread

8.3. WHEN database query fails THEN the system SHALL catch error, log to console with [ERP] prefix, and display user-friendly toast

8.4. WHEN network connection is lost THEN the system SHALL detect fetch failures and suggest checking internet connection

8.5. WHEN Excel file format is invalid THEN the system SHALL display warning about expected format and offer template download

8.6. WHEN import encounters duplicate SKU THEN the system SHALL treat as UPDATE operation rather than failing

8.7. WHEN stock validation prevents operation THEN the system SHALL explain specific constraint that failed (e.g., "insufficient stock available")

8.8. WHEN product creation fails unique constraint THEN the system SHALL inform user that SKU already exists

8.9. WHEN console logging is active THEN the system SHALL use structured format: `[ERP] 📊 Message` with appropriate emoji indicators

8.10. WHEN operations complete successfully THEN the system SHALL log success with green checkmark emoji and summary statistics

---

## Non-Functional Requirements

### Security
- All database operations SHALL use Supabase Row Level Security policies
- Wholesale cost data SHALL remain hidden from public/client roles
- File uploads SHALL be client-side processed (no server upload required)

### Compatibility
- SHALL support modern browsers: Chrome 90+, Firefox 88+, Safari 14+, Edge 90+
- SHALL function with JavaScript ES6 modules
- SHALL integrate with existing Supabase SDK v2

### Maintainability
- Code SHALL follow existing modular pattern (inventory-excel.js module)
- Functions SHALL include JSDoc-style comments
- Console logs SHALL use consistent [ERP] prefix for filtering

---

## Dependencies

### External Libraries
- **SheetJS** (xlsx v0.20.1): Excel file parsing and generation
- **Supabase JS SDK** (v2): Database client already integrated
- **Font Awesome** (v6.4): Icon library already integrated

### Internal Modules
- `app.js`: supabaseClient, showToast, getProductById, cargarProductos
- `auth.js`: currentUser, currentRole, updateNavUI, updateAdminPanel
- `styles.css`: glass-card, btn-primary, gradient-text, badge styles

### Database Tables
- `productos`: Main product catalog
- `productos_costos`: Wholesale pricing (private)
- `categorias`: Product categories (reference data)
- `movimientos_inventario`: Inventory transaction log
- `lotes_importacion_excel`: Import batch tracking
- `profiles`: User authentication and roles

---

## Out of Scope

The following are explicitly **not included** in this phase:

- Multi-refaccionaria support (single-tenant only)
- Barcode scanning for product entry
- Automated reorder suggestions
- Supplier management features
- Sales analytics and reporting
- Product image uploads (URLs only)
- CSV import format (Excel only)
- Mobile-specific ERP app
- Integration with external accounting systems

---

## Success Metrics

### Functional
- ✅ All 8 dashboard metrics display correctly with live data
- ✅ Excel template downloads with 5 sample rows
- ✅ Import correctly processes NEW and UPDATE operations
- ✅ CRUD operations persist to database and refresh UI
- ✅ Role-based access prevents unauthorized usage

### Technical
- ✅ Zero console errors during normal operation
- ✅ All database queries use parameterized Supabase client methods
- ✅ Import of 50 products completes within 10 seconds
- ✅ Dashboard loads in <2 seconds with 1000+ products

### UX
- ✅ Toast notifications appear for all user actions
- ✅ Loading states prevent duplicate submissions
- ✅ Tables support search/filter without page reload
- ✅ Modal workflows can be canceled without side effects

---

## Glossary

- **SKU**: Stock Keeping Unit, unique product identifier (maps to `numero_parte`)
- **Wholesale Price**: Cost paid to supplier (stored in `productos_costos`)
- **Retail Price**: Public sale price (stored in `productos.precio`)
- **Margin**: Profit per unit (retail - wholesale)
- **ROI**: Return on Investment percentage
- **Soft Delete**: Setting `activo = false` instead of removing records
- **UPSERT**: Insert if new, update if exists (based on unique constraint)
- **ERP**: Enterprise Resource Planning (inventory management in this context)
