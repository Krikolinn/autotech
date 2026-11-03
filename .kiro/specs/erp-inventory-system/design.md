# Design: ERP Inventory System for AutoTech Pro

## Overview

The ERP Inventory System extends AutoTech Pro with comprehensive inventory management capabilities for store administrators. The system follows a modular architecture integrating with existing Supabase backend, authentication system, and glassmorphism UI framework.

**Feature Scope:** Administrative inventory management including:
- Real-time financial dashboard with 6 key metrics
- Bulk Excel import/export for supplier inventory updates  
- Individual product CRUD operations with search
- Role-based access control for employees and administrators
- Wholesale cost tracking separate from public retail pricing

**Technology Stack:**
- **Frontend:** JavaScript ES6 modules, HTML5, CSS3 with glassmorphism
- **Backend:** Supabase (PostgreSQL + REST API)
- **Libraries:** SheetJS v0.20.1 for Excel processing, Font Awesome 6.4 for icons
- **Authentication:** Supabase Auth with custom role system

**Integration Points:**
- `app.js` - Core application state and database client
- `auth.js` - User authentication and role management
- `styles.css` - Shared UI styling framework
- Supabase tables: `productos`, `productos_costos`, `movimientos_inventario`, `lotes_importacion_excel`

---

## Architecture

### System Components

```
┌─────────────────────────────────────────────────────────────────┐
│                        CLIENT LAYER                              │
├─────────────────────────────────────────────────────────────────┤
│  index.html                                                      │
│  ├── SheetJS CDN (v0.20.1)                                      │
│  ├── ERP Modal Container (#erp-modal)                           │
│  ├── Edit Product Modal (#modal-editar-producto)                │
│  └── Enhanced Admin Panel (#admin-panel)                        │
├─────────────────────────────────────────────────────────────────┤
│  inventory-excel.js (NEW MODULE)                                │
│  ├── Dashboard: loadDashboard(), renderDashboard()             │
│  ├── Excel: descargarPlantillaExcel(), handleFileSelect()      │
│  ├── Import: processExcelData(), confirmarImportacion()        │
│  ├── CRUD: loadInventoryTable(), editarProducto()              │
│  └── State: dashboardData, previewData, currentProducts        │
├─────────────────────────────────────────────────────────────────┤
│  auth.js (MODIFIED)                                             │
│  ├── currentRole tracking                                       │
│  ├── updateAdminPanel() - role-based visibility                │
│  └── cambiarRolTemporal() - dev testing                        │
├─────────────────────────────────────────────────────────────────┤
│  app.js (INTERFACE PROVIDER)                                    │
│  ├── supabaseClient - database connection                      │
│  ├── showToast() - user notifications                          │
│  ├── getProductById() - product lookup                         │
│  └── cargarProductos() - catalog refresh                       │
├─────────────────────────────────────────────────────────────────┤
│                       SUPABASE LAYER                            │
├─────────────────────────────────────────────────────────────────┤
│  productos                                                       │
│  ├── Core: id, numero_parte (SKU), nombre, categoria_id        │
│  ├── Vehicle: marca_vehiculo, modelo_vehiculo, anos_compatible │
│  ├── Pricing: precio (retail), stock, stock_minimo             │
│  ├── Media: imagen_url, descripcion                            │
│  └── Status: activo (soft delete flag)                         │
├─────────────────────────────────────────────────────────────────┤
│  productos_costos (PRIVATE)                                     │
│  ├── producto_id (FK → productos.id)                           │
│  ├── precio_compra_mayorista (wholesale cost)                  │
│  ├── proveedor, fecha_compra                                   │
│  └── RLS: accessible only to authenticated admins              │
├─────────────────────────────────────────────────────────────────┤
│  movimientos_inventario                                         │
│  ├── producto_id, tipo_movimiento, cantidad                    │
│  ├── precio_unitario, usuario_id, notas                        │
│  └── Audit trail for all inventory changes                     │
├─────────────────────────────────────────────────────────────────┤
│  lotes_importacion_excel                                        │
│  ├── nombre_archivo, usuario_id, created_at                    │
│  ├── piezas_nuevas, piezas_actualizadas                        │
│  └── inversion_total (batch summary)                           │
└─────────────────────────────────────────────────────────────────┘
```

---

## Components and Interfaces

### Module Design: inventory-excel.js

### Module Structure

```javascript
/* inventory-excel.js */

// ── IMPORTS ────────────────────────────────
import { supabaseClient, showToast, getProductById } from './app.js';
import { currentUser, currentRole } from './auth.js';

// ── STATE MANAGEMENT ───────────────────────
let dashboardData = null;      // Cached financial metrics
let previewData = [];          // Staged import data
let currentProducts = [];      // Inventory table data

// ── PUBLIC API ─────────────────────────────
export {
  // Dashboard
  loadDashboard,
  verStockBajo,
  
  // Excel Import
  descargarPlantillaExcel,
  handleFileSelect,
  cancelarImportacion,
  confirmarImportacion,
  
  // Product CRUD
  loadInventoryTable,
  buscarInventario,
  editarProducto,
  calcularMargenEdicion,
  guardarEdicionProducto,
  eliminarProducto,
  
  // Enhanced New Product
  calcularMargenNuevo,
  guardarNuevaRefaccionERP
};
```

### Dashboard Component

**Purpose:** Display real-time financial metrics by aggregating data from `productos` and `productos_costos` tables.

**Data Flow:**
1. Fetch all active products: `SELECT * FROM productos WHERE activo = true`
2. Fetch wholesale costs: `SELECT * FROM productos_costos WHERE producto_id IN (...)`
3. Build cost map: `costosMap[producto_id] = precio_compra_mayorista`
4. Calculate metrics:
   - `totalPiezas = productos.length`
   - `stockTotal = sum(productos.stock)`
   - `inversionAcumulada = sum(precio_compra * stock)`
   - `valorComercial = sum(precio_venta * stock)`
   - `margenUtilidad = valorComercial - inversionAcumulada`
   - `roi = (margenUtilidad / inversionAcumulada) * 100`
   - `piezasStockBajo = count(stock <= stock_minimo)`
5. Render 6 metric cards with formatted values

**Key Functions:**

```javascript
async function loadDashboard() {
  // Verify role permissions
  if (currentRole !== 'empleado' && currentRole !== 'admin_refaccionaria') {
    console.warn('[ERP] Unauthorized access');
    return;
  }
  
  // Fetch productos
  const { data: productos, error } = await supabaseClient
    .from('productos')
    .select('id, nombre, stock, precio, activo, stock_minimo')
    .eq('activo', true);
  
  if (error) throw error;
  
  // Fetch costos
  const productIds = productos.map(p => p.id);
  const { data: costos } = await supabaseClient
    .from('productos_costos')
    .select('producto_id, precio_compra_mayorista')
    .in('producto_id', productIds);
  
  // Build cost map
  const costosMap = {};
  (costos || []).forEach(c => {
    costosMap[c.producto_id] = c.precio_compra_mayorista;
  });
  
  // Calculate all metrics...
  dashboardData = { totalPiezas, stockTotal, inversionAcumulada, ... };
  
  renderDashboard();
}
```

**Metric Cards Layout:**

```html
<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
  <!-- Card 1: Inventory -->
  <div class="metric-card">
    <i class="fa-solid fa-boxes-stacked text-blue-400"></i>
    <div class="text-3xl font-black">{totalPiezas}</div>
    <div class="text-xs">piezas diferentes</div>
    <div>{stockTotal} unidades totales</div>
  </div>
  
  <!-- Card 2: Investment -->
  <div class="metric-card">
    <i class="fa-solid fa-wallet text-amber-400"></i>
    <div class="gradient-text">${inversionAcumulada}</div>
    <div>costo mayorista total</div>
  </div>
  
  <!-- Cards 3-6: Commercial Value, Profit, ROI, Alerts -->
  ...
</div>
```

---

### Excel Import Component

**Purpose:** Enable bulk inventory updates via Excel file upload using SheetJS library.

**Import Workflow:**

```
┌──────────────┐
│ 1. Template  │ → descargarPlantillaExcel()
│   Download   │   • Generate 5-row sample Excel
└──────┬───────┘   • Include all required columns
       │
       v
┌──────────────┐
│ 2. File      │ → handleFileSelect(event)
│   Selection  │   • Read file via FileReader
└──────┬───────┘   • Parse with XLSX.read()
       │
       v
┌──────────────┐
│ 3. Data      │ → processExcelData(jsonData)
│   Processing │   • Fetch existing productos
└──────┬───────┘   • Match by SKU (numero_parte)
       │           • Classify NEW vs UPDATE
       v
┌──────────────┐
│ 4. Preview   │ → renderPreview()
│   Display    │   • Show summary stats
└──────┬───────┘   • Display comparison table
       │           • Calculate totals
       v
┌──────────────┐
│ 5. Confirm   │ → confirmarImportacion()
│   Import     │   • INSERT new productos
└──────┬───────┘   • UPDATE existing productos
       │           • UPSERT productos_costos
       │           • Log movimientos_inventario
       v           • Record lotes_importacion_excel
┌──────────────┐
│ 6. Refresh   │ → Reload all views
│   Views      │   • Dashboard metrics
└──────────────┘   • Inventory table
                   • Public catalog
```

**Template Generation:**

```javascript
function descargarPlantillaExcel() {
  const plantillaData = [
    {
      'SKU': 'BAL-001-CER',
      'Nombre': 'Balatas Delanteras Cerámicas',
      'Marca_Pieza': 'Brembo',
      'Categoria_ID': 1,
      'Marca_Vehiculo': 'Nissan',
      'Modelo_Vehiculo': 'Versa',
      'Anos_Compatible': '2015-2023',
      'Cantidad': 20,
      'Precio_Compra_Mayorista': 380.00,
      'Precio_Venta_Publico': 450.00,
      'Imagen_URL': 'https://...',
      'Descripcion': 'Balatas cerámicas...'
    },
    // ... 4 more sample rows
  ];
  
  const ws = XLSX.utils.json_to_sheet(plantillaData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lote Mayorista');
  XLSX.writeFile(wb, 'lote_mayorista_autotech.xlsx');
}
```

**SKU Matching Logic:**

```javascript
async function processExcelData(jsonData) {
  // Fetch existing products
  const { data: productosActuales } = await supabaseClient
    .from('productos')
    .select('id, numero_parte, stock, precio');
  
  // Build lookup map
  const productosMap = {};
  productosActuales.forEach(p => {
    productosMap[p.numero_parte.toUpperCase()] = p;
  });
  
  // Process each Excel row
  previewData = jsonData.map(row => {
    const sku = String(row.SKU || '').trim().toUpperCase();
    const productoExistente = productosMap[sku];
    
    return {
      sku,
      nombre: row.Nombre,
      cantidad: Number(row.Cantidad),
      precio_compra: Number(row.Precio_Compra_Mayorista),
      precio_venta: Number(row.Precio_Venta_Publico),
      margen: precio_venta - precio_compra,
      
      // Classification metadata
      es_nuevo: !productoExistente,
      stock_actual: productoExistente ? productoExistente.stock : 0,
      stock_nuevo: productoExistente 
        ? productoExistente.stock + cantidad 
        : cantidad,
      producto_id: productoExistente?.id || null
    };
  });
  
  renderPreview();
}
```

**UPSERT Operations:**

```javascript
async function confirmarImportacion() {
  for (const item of previewData) {
    if (item.es_nuevo) {
      // INSERT new product
      const { data: newProduct } = await supabaseClient
        .from('productos')
        .insert([{
          numero_parte: item.sku,
          nombre: item.nombre,
          precio: item.precio_venta,
          stock: item.cantidad,
          // ... other fields
        }])
        .select()
        .single();
      
      // INSERT cost record
      await supabaseClient
        .from('productos_costos')
        .insert([{
          producto_id: newProduct.id,
          precio_compra_mayorista: item.precio_compra
        }]);
        
    } else {
      // UPDATE existing product
      await supabaseClient
        .from('productos')
        .update({
          stock: item.stock_nuevo,
          precio: item.precio_venta
        })
        .eq('id', item.producto_id);
      
      // UPSERT cost record
      await supabaseClient
        .from('productos_costos')
        .upsert({
          producto_id: item.producto_id,
          precio_compra_mayorista: item.precio_compra
        }, { onConflict: 'producto_id' });
    }
    
    // Log movement
    await supabaseClient
      .from('movimientos_inventario')
      .insert([{
        producto_id: item.producto_id,
        tipo_movimiento: 'entrada_compra',
        cantidad: item.cantidad,
        precio_unitario: item.precio_compra,
        usuario_id: currentUser.id
      }]);
  }
  
  // Record batch
  await supabaseClient
    .from('lotes_importacion_excel')
    .insert([{
      nombre_archivo: 'importacion_' + Date.now() + '.xlsx',
      usuario_id: currentUser.id,
      piezas_nuevas: countNuevas,
      piezas_actualizadas: countActualizadas,
      inversion_total: totalInversion
    }]);
}
```

---

### Product CRUD Component

**Purpose:** Provide individual product management interface with search, edit, and delete operations.

**Inventory Table Features:**
- Real-time search filtering (name, SKU, vehicle brand)
- Stock level highlighting (orange for low stock)
- Margin calculation display
- Edit and delete action buttons
- Responsive layout with horizontal scroll on mobile

**Data Loading:**

```javascript
async function loadInventoryTable() {
  // Fetch all products (including inactive for audit purposes)
  const { data: productos } = await supabaseClient
    .from('productos')
    .select('*')
    .order('id', { ascending: false });
  
  // Fetch wholesale costs
  const productIds = productos.map(p => p.id);
  const { data: costos } = await supabaseClient
    .from('productos_costos')
    .select('producto_id, precio_compra_mayorista')
    .in('producto_id', productIds);
  
  // Merge data
  const costosMap = {};
  costos.forEach(c => {
    costosMap[c.producto_id] = c.precio_compra_mayorista;
  });
  
  currentProducts = productos.map(p => ({
    ...p,
    precio_compra: costosMap[p.id] || 0
  }));
  
  renderInventoryTable();
}
```

**Search Filter:**

```javascript
function renderInventoryTable() {
  const searchTerm = document.getElementById('inventory-search').value.toLowerCase();
  
  const filtered = searchTerm 
    ? currentProducts.filter(p => 
        p.nombre.toLowerCase().includes(searchTerm) ||
        p.numero_parte.toLowerCase().includes(searchTerm) ||
        p.marca_vehiculo.toLowerCase().includes(searchTerm)
      )
    : currentProducts;
  
  // Render table rows...
}
```

**Edit Flow:**

```javascript
async function editarProducto(productId) {
  const producto = currentProducts.find(p => p.id === productId);
  
  // Populate edit modal form
  document.getElementById('edit-producto-id').value = producto.id;
  document.getElementById('edit-nombre').value = producto.nombre;
  document.getElementById('edit-numero-parte').value = producto.numero_parte;
  document.getElementById('edit-precio-compra').value = producto.precio_compra;
  document.getElementById('edit-precio-venta').value = producto.precio;
  // ... populate all fields
  
  // Show real-time margin
  calcularMargenEdicion();
  
  // Open modal
  document.getElementById('modal-editar-producto').classList.remove('hidden');
}

async function guardarEdicionProducto() {
  const productId = Number(document.getElementById('edit-producto-id').value);
  
  const datosActualizados = {
    nombre: document.getElementById('edit-nombre').value.trim(),
    numero_parte: document.getElementById('edit-numero-parte').value.trim(),
    precio: Number(document.getElementById('edit-precio-venta').value),
    stock: Number(document.getElementById('edit-stock').value),
    // ... gather all fields
  };
  
  // Update product
  await supabaseClient
    .from('productos')
    .update(datosActualizados)
    .eq('id', productId);
  
  // Update cost
  const precioCompra = Number(document.getElementById('edit-precio-compra').value);
  await supabaseClient
    .from('productos_costos')
    .upsert({
      producto_id: productId,
      precio_compra_mayorista: precioCompra
    }, { onConflict: 'producto_id' });
  
  // Refresh all views
  await loadInventoryTable();
  await loadDashboard();
  if (window.cargarProductos) {
    await window.cargarProductos();
  }
}
```

**Soft Delete:**

```javascript
async function eliminarProducto(productId, nombreProducto) {
  if (!confirm(`¿Eliminar "${nombreProducto}"?`)) return;
  
  // Soft delete: set activo = false
  await supabaseClient
    .from('productos')
    .update({ activo: false })
    .eq('id', productId);
  
  // Refresh views
  await loadInventoryTable();
  await loadDashboard();
}
```

---

### Real-Time Margin Calculator

**Purpose:** Provide instant feedback on profit margins when entering or editing prices.

```javascript
function calcularMargenEdicion() {
  const precioCompra = Number(document.getElementById('edit-precio-compra').value) || 0;
  const precioVenta = Number(document.getElementById('edit-precio-venta').value) || 0;
  
  const margen = precioVenta - precioCompra;
  const porcentaje = precioCompra > 0 ? (margen / precioCompra) * 100 : 0;
  
  const margenEl = document.getElementById('edit-margen-display');
  margenEl.innerHTML = `
    <span class="${margen > 0 ? 'text-purple-400' : 'text-red-400'} font-black">
      $${margen.toFixed(2)}
    </span>
    <span class="text-zinc-500 text-xs ml-2">(${porcentaje.toFixed(1)}%)</span>
  `;
}

// Attach to input change events
document.getElementById('edit-precio-compra').addEventListener('input', calcularMargenEdicion);
document.getElementById('edit-precio-venta').addEventListener('input', calcularMargenEdicion);
```

---

## Authentication Integration

### Role-Based Access Control

**Authorized Roles:**
- `empleado` - Store employees with full ERP access
- `admin_refaccionaria` - Store managers with full ERP access
- `superadmin` - System administrators (future expansion)

**Unauthorized Roles:**
- `cliente` - Regular customers (no ERP access)
- `null` / `undefined` - Anonymous users (no ERP access)

**Permission Checks:**

```javascript
// In auth.js
function updateAdminPanel(role) {
  const panel = document.getElementById('admin-panel');
  
  if (role === 'empleado' || role === 'admin_refaccionaria') {
    panel.classList.remove('hidden');
    
    // Auto-load ERP dashboard
    if (window.ERPModule) {
      window.ERPModule.loadDashboard();
    }
  } else {
    panel.classList.add('hidden');
  }
}

// In inventory-excel.js
async function loadDashboard() {
  if (currentRole !== 'empleado' && currentRole !== 'admin_refaccionaria') {
    console.warn('[ERP] Unauthorized access attempt');
    showToast('No tienes permisos para acceder al ERP', 'warning');
    return;
  }
  
  // Proceed with loading...
}
```

**Development Testing Function:**

```javascript
// In auth.js - for testing purposes only
export function cambiarRolTemporal(nuevoRol) {
  if (!currentUser) {
    showToast('Inicia sesión primero', 'warning');
    return;
  }
  
  console.log(`[Auth] 🧪 Changing temporary role to: ${nuevoRol}`);
  
  currentRole = nuevoRol;
  updateNavUI(currentUser, nuevoRol);
  updateAdminPanel(nuevoRol);
  
  showToast(`Rol temporalmente cambiado a: ${nuevoRol}`, 'info');
  
  // Reload ERP if in admin mode
  if (nuevoRol === 'empleado' || nuevoRol === 'admin_refaccionaria') {
    if (window.ERPModule) {
      setTimeout(() => {
        window.ERPModule.loadDashboard();
        window.ERPModule.loadInventoryTable();
      }, 500);
    }
  }
}
```

---

## UI Component Design

### ERP Modal Structure

```html
<!-- Main ERP Modal -->
<div id="erp-modal" class="fixed inset-0 modal-backdrop hidden z-50">
  <div class="modal-panel rounded-3xl w-full max-w-6xl">
    
    <!-- Modal Header -->
    <div class="flex justify-between items-center mb-6">
      <h2 class="text-2xl font-black gradient-text">Sistema ERP</h2>
      <button onclick="window.ERPModule.cerrarModal()" class="btn-close">✕</button>
    </div>
    
    <!-- Tab Navigation -->
    <div class="flex gap-2 mb-6">
      <button class="erp-tab active" onclick="switchERPTab('dashboard')">
        <i class="fa-solid fa-chart-line"></i> Dashboard
      </button>
      <button class="erp-tab" onclick="switchERPTab('import')">
        <i class="fa-solid fa-file-excel"></i> Importar Excel
      </button>
      <button class="erp-tab" onclick="switchERPTab('inventory')">
        <i class="fa-solid fa-boxes-stacked"></i> Gestión de Productos
      </button>
    </div>
    
    <!-- Tab Content: Dashboard -->
    <div id="erp-tab-dashboard" class="erp-tab-content">
      <div id="dashboard-metrics">
        <!-- 6 metric cards rendered here -->
      </div>
    </div>
    
    <!-- Tab Content: Import -->
    <div id="erp-tab-import" class="erp-tab-content hidden">
      <div class="flex gap-3 mb-6">
        <button onclick="window.ERPModule.descargarPlantillaExcel()" class="btn-primary">
          <i class="fa-solid fa-download"></i> Descargar Plantilla Excel
        </button>
        <label class="btn-secondary cursor-pointer">
          <i class="fa-solid fa-upload"></i> Cargar Archivo Excel
          <input type="file" id="file-input-excel" accept=".xlsx,.xls" class="hidden" 
            onchange="window.ERPModule.handleFileSelect(event)">
        </label>
      </div>
      <div id="excel-preview">
        <!-- Preview table rendered here after file selection -->
      </div>
    </div>
    
    <!-- Tab Content: Inventory -->
    <div id="erp-tab-inventory" class="erp-tab-content hidden">
      <div class="mb-4">
        <input type="text" id="inventory-search" placeholder="Buscar por nombre, SKU, vehículo..."
          oninput="window.ERPModule.buscarInventario()" class="search-input w-full">
      </div>
      <div id="inventory-table">
        <!-- Product table rendered here -->
      </div>
    </div>
    
  </div>
</div>
```

### Edit Product Modal

```html
<!-- Edit Product Modal -->
<div id="modal-editar-producto" class="fixed inset-0 modal-backdrop hidden z-50">
  <div class="modal-panel rounded-3xl w-full max-w-2xl">
    
    <h3 class="text-xl font-black text-white mb-6">Editar Producto</h3>
    
    <form id="form-editar-producto" onsubmit="event.preventDefault(); window.ERPModule.guardarEdicionProducto()">
      
      <input type="hidden" id="edit-producto-id">
      
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        
        <!-- Nombre -->
        <div class="input-wrapper">
          <label class="input-label">Nombre del Producto *</label>
          <input type="text" id="edit-nombre" required class="search-input">
        </div>
        
        <!-- SKU -->
        <div class="input-wrapper">
          <label class="input-label">Número de Parte (SKU) *</label>
          <input type="text" id="edit-numero-parte" required class="search-input">
        </div>
        
        <!-- Categoría -->
        <div class="input-wrapper">
          <label class="input-label">Categoría *</label>
          <select id="edit-categoria" required class="select-control">
            <option value="1">Frenos</option>
            <option value="2">Suspensión</option>
            <option value="3">Motor</option>
            <option value="4">Eléctrico</option>
            <option value="5">Combustible</option>
          </select>
        </div>
        
        <!-- Marca Vehículo -->
        <div class="input-wrapper">
          <label class="input-label">Marca de Vehículo *</label>
          <input type="text" id="edit-marca-vehiculo" required class="search-input">
        </div>
        
        <!-- Modelo Vehículo -->
        <div class="input-wrapper">
          <label class="input-label">Modelo</label>
          <input type="text" id="edit-modelo-vehiculo" class="search-input">
        </div>
        
        <!-- Años Compatible -->
        <div class="input-wrapper">
          <label class="input-label">Años Compatible</label>
          <input type="text" id="edit-anos-compatible" placeholder="2015-2023" class="search-input">
        </div>
        
        <!-- Stock -->
        <div class="input-wrapper">
          <label class="input-label">Stock *</label>
          <input type="number" id="edit-stock" required min="0" class="search-input">
        </div>
        
        <!-- Precio Compra -->
        <div class="input-wrapper">
          <label class="input-label">Precio Compra (Mayorista) *</label>
          <input type="number" id="edit-precio-compra" required min="0" step="0.01" 
            oninput="window.ERPModule.calcularMargenEdicion()" class="search-input">
        </div>
        
        <!-- Precio Venta -->
        <div class="input-wrapper">
          <label class="input-label">Precio Venta (Público) *</label>
          <input type="number" id="edit-precio-venta" required min="0" step="0.01"
            oninput="window.ERPModule.calcularMargenEdicion()" class="search-input">
        </div>
        
        <!-- Margen Display -->
        <div class="flex items-center">
          <div class="text-xs text-zinc-500 uppercase tracking-wider mb-1">Margen de Utilidad</div>
          <div id="edit-margen-display" class="text-lg font-black">
            <!-- Calculated margin shown here -->
          </div>
        </div>
        
        <!-- Imagen URL (full width) -->
        <div class="input-wrapper col-span-2">
          <label class="input-label">URL de Imagen</label>
          <input type="url" id="edit-imagen-url" class="search-input">
        </div>
        
        <!-- Descripción (full width) -->
        <div class="input-wrapper col-span-2">
          <label class="input-label">Descripción</label>
          <textarea id="edit-descripcion" rows="3" class="search-input"></textarea>
        </div>
        
      </div>
      
      <!-- Form Actions -->
      <div class="flex justify-end gap-3 mt-6">
        <button type="button" onclick="document.getElementById('modal-editar-producto').classList.add('hidden')"
          class="btn-secondary px-6 py-3 rounded-xl">Cancelar</button>
        <button type="submit" id="btn-guardar-edicion" class="btn-primary px-6 py-3 rounded-xl">
          <i class="fa-solid fa-save mr-2"></i>Guardar Cambios
        </button>
      </div>
      
    </form>
    
  </div>
</div>
```

### Enhanced New Product Form

**Modifications to existing form in index.html:**

```html
<!-- Add wholesale price field after retail price -->
<div class="input-wrapper">
  <label class="input-label">Precio Compra Mayorista</label>
  <input type="number" id="nuevo-precio-compra" step="0.01" min="0" 
    oninput="window.ERPModule.calcularMargenNuevo()" class="search-input">
</div>

<!-- Add margin display below prices -->
<div class="col-span-2">
  <div id="nuevo-margen-display" class="text-center py-2 text-sm">
    <!-- Calculated margin shown here -->
  </div>
</div>
```

**Update form submit handler:**

```javascript
// Replace window.guardarNuevaRefaccion with:
window.guardarNuevaRefaccion = window.ERPModule.guardarNuevaRefaccionERP;
```

---

## Styling Guidelines

### Glassmorphism Effects

```css
/* ERP Modal */
.modal-panel {
  background: rgba(18, 18, 18, 0.95);
  backdrop-filter: blur(40px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 25px 50px rgba(0, 0, 0, 0.8);
}

/* Metric Cards */
.metric-card {
  background: rgba(255, 255, 255, 0.03);
  backdrop-filter: blur(20px);
  border: 1px solid rgba(255, 255, 255, 0.07);
  transition: all 0.3s ease-out;
}
.metric-card:hover {
  border-color: rgba(249, 115, 22, 0.3);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}

/* Tab Navigation */
.erp-tab {
  padding: 12px 20px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  transition: all 0.25s ease-out;
  cursor: pointer;
}
.erp-tab.active {
  background: linear-gradient(135deg, #f97316, #ea580c);
  border-color: transparent;
  box-shadow: 0 4px 15px rgba(249, 115, 22, 0.3);
}
```

### Color Palette

```javascript
const ERP_COLORS = {
  // Status indicators
  success: '#22c55e',    // Green - positive margins, success
  warning: '#f59e0b',    // Amber - low stock alerts
  error: '#ef4444',      // Red - negative margins, errors
  info: '#3b82f6',       // Blue - general info
  
  // Data visualization
  investment: '#f59e0b', // Amber - wholesale costs
  revenue: '#22c55e',    // Green - retail value
  profit: '#a855f7',     // Purple - margins
  
  // UI elements
  primary: '#f97316',    // Orange - brand color
  glass: 'rgba(255,255,255,0.03)', // Transparent white
  border: 'rgba(255,255,255,0.07)'
};
```

### Typography

```css
/* Headings */
.erp-heading {
  font-family: 'Inter', sans-serif;
  font-weight: 900; /* Black */
  letter-spacing: -0.02em;
}

/* Metrics */
.metric-value {
  font-size: 1.875rem; /* 30px */
  font-weight: 900;
  line-height: 1;
}

/* Currency */
.currency-display {
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
}

/* Labels */
.input-label {
  font-size: 0.625rem; /* 10px */
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #71717a; /* zinc-500 */
}
```

---

## Data Models

### Database Schema

The ERP system interacts with four primary tables in the Supabase/PostgreSQL database:

**productos (Main Product Catalog)**
```typescript
interface Producto {
  id: bigint;                    // Primary key
  numero_parte: string;          // SKU (unique identifier)
  nombre: string;                // Product name
  categoria_id: number;          // FK → categorias.id
  marca_vehiculo: string;        // Vehicle brand (e.g., "Nissan")
  modelo_vehiculo: string;       // Vehicle model (e.g., "Versa")
  anos_compatible: string;       // Compatible years (e.g., "2015-2023")
  modelo_ano: string;            // Year range as text
  precio: decimal(10,2);         // Retail price (public)
  stock: number;                 // Current inventory quantity
  stock_minimo: number;          // Low stock threshold (default: 5)
  imagen_url: string;            // Product image URL
  descripcion: text;             // Product description
  activo: boolean;               // Soft delete flag (default: true)
  created_at: timestamptz;
  updated_at: timestamptz;
}
```

**productos_costos (Private Wholesale Pricing)**
```typescript
interface ProductoCosto {
  producto_id: bigint;           // PK, FK → productos.id
  precio_compra_mayorista: decimal(10,2); // Wholesale cost
  proveedor: string;             // Supplier name
  fecha_compra: date;            // Purchase date
  created_at: timestamptz;
}
```
*RLS Policy: Accessible only to authenticated admin users*

**movimientos_inventario (Audit Trail)**
```typescript
interface MovimientoInventario {
  id: bigint;                    // Primary key
  producto_id: bigint;           // FK → productos.id
  tipo_movimiento: string;       // 'entrada_compra' | 'entrada_ajuste' | 'salida_venta' | 'salida_ajuste'
  cantidad: number;              // Quantity changed (positive or negative)
  precio_unitario: decimal(10,2); // Unit price at time of movement
  lote_id: bigint;               // FK → lotes_importacion_excel.id (optional)
  pedido_id: bigint;             // FK → pedidos.id (optional)
  usuario_id: uuid;              // FK → auth.users.id
  notas: text;                   // Additional notes
  created_at: timestamptz;
}
```

**lotes_importacion_excel (Import Batch Tracking)**
```typescript
interface LoteImportacion {
  id: bigint;                    // Primary key
  refaccionaria_id: bigint;      // FK → refaccionarias.id (default: 1)
  nombre_archivo: string;        // Excel filename
  usuario_id: uuid;              // FK → auth.users.id
  piezas_nuevas: number;         // Count of new products inserted
  piezas_actualizadas: number;   // Count of products updated
  inversion_total: decimal(12,2); // Total wholesale cost of batch
  created_at: timestamptz;
}
```

### Application State Models

**Dashboard Metrics**
```typescript
interface DashboardData {
  totalPiezas: number;           // Count of unique products
  stockTotal: number;            // Sum of all stock quantities
  inversionAcumulada: number;    // Total wholesale investment
  valorComercial: number;        // Total potential retail revenue
  margenUtilidad: number;        // Gross profit margin
  roi: number;                   // Return on investment percentage
  piezasStockBajo: number;       // Count of products below stock_minimo
}
```

**Excel Import Preview**
```typescript
interface PreviewItem {
  // Source data
  sku: string;
  nombre: string;
  marca_pieza: string;
  categoria_id: number;
  marca_vehiculo: string;
  modelo_vehiculo: string;
  anos_compatible: string;
  cantidad: number;
  precio_compra: number;
  precio_venta: number;
  imagen_url: string;
  descripcion: string;
  
  // Calculated fields
  margen: number;                // precio_venta - precio_compra
  
  // Classification metadata
  es_nuevo: boolean;             // True if SKU not in database
  stock_actual: number;          // Current stock (0 if new)
  stock_nuevo: number;           // Stock after import
  producto_id: bigint | null;    // Existing product ID (null if new)
}
```

**Current Inventory Table**
```typescript
interface InventoryProduct {
  // From productos table
  id: bigint;
  numero_parte: string;
  nombre: string;
  categoria_id: number;
  marca_vehiculo: string;
  stock: number;
  stock_minimo: number;
  precio: number;                // Retail price
  imagen_url: string;
  activo: boolean;
  
  // Joined from productos_costos
  precio_compra: number;         // Wholesale cost
  
  // Calculated
  margen: number;                // precio - precio_compra
}
```

---

## Error Handling

### Error Categories and Strategies

**1. Database Errors**
```javascript
try {
  const { data, error } = await supabaseClient.from('productos').select('*');
  if (error) throw error;
} catch (err) {
  console.error('[ERP] ❌ Database error:', err);
  
  // Provide specific user guidance
  if (err.code === '42P01') {
    showToast('Error de configuración: tabla no encontrada', 'error');
  } else if (err.code === '23505') {
    showToast('El SKU ya existe en el catálogo', 'warning');
  } else {
    showToast('Error de base de datos: ' + err.message, 'error');
  }
}
```

**2. File Processing Errors**
```javascript
try {
  const data = new Uint8Array(e.target.result);
  const workbook = XLSX.read(data, { type: 'array' });
} catch (err) {
  console.error('[ERP] ❌ Excel parsing error:', err);
  showToast('Formato de archivo inválido. Descarga la plantilla Excel.', 'error');
}
```

**3. Validation Errors**
```javascript
function validateProductData(product) {
  const errors = [];
  
  if (!product.nombre || product.nombre.trim() === '') {
    errors.push('Nombre de producto requerido');
  }
  
  if (!product.numero_parte || product.numero_parte.trim() === '') {
    errors.push('SKU requerido');
  }
  
  if (product.precio < 0) {
    errors.push('Precio no puede ser negativo');
  }
  
  if (product.stock < 0) {
    errors.push('Stock no puede ser negativo');
  }
  
  if (errors.length > 0) {
    throw new Error(errors.join(', '));
  }
}
```

**4. Permission Errors**
```javascript
function requireAdmin(operation) {
  if (currentRole !== 'empleado' && currentRole !== 'admin_refaccionaria') {
    console.warn(`[ERP] ⚠️  Unauthorized ${operation} attempt`);
    showToast('No tienes permisos para esta operación', 'warning');
    return false;
  }
  return true;
}
```

### Console Logging Standards

```javascript
// Success operations
console.log('[ERP] ✅ Dashboard loaded successfully');
console.log('[ERP] ✅ 15 products imported: 10 new, 5 updated');

// In-progress operations
console.log('[ERP] 📊 Loading dashboard metrics...');
console.log('[ERP] 📁 Reading Excel file: inventory_update.xlsx');
console.log('[ERP] 🔄 Processing 25 rows...');

// Warnings
console.warn('[ERP] ⚠️  Stock below minimum for 3 products');
console.warn('[ERP] ⚠️  Negative margin detected: SKU-001');

// Errors
console.error('[ERP] ❌ Failed to load dashboard:', error);
console.error('[ERP] ❌ Import aborted: duplicate SKU found');
```

---

## Performance Optimization

### Data Loading Strategy

**1. Lazy Loading**
- Dashboard metrics load only when ERP modal is opened
- Inventory table loads on-demand when tab is activated
- Preview data generated client-side without server round-trips

**2. Caching**
```javascript
// Cache dashboard data for 5 minutes
let dashboardCache = null;
let dashboardCacheTime = 0;
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

async function loadDashboard(forceRefresh = false) {
  const now = Date.now();
  
  if (!forceRefresh && dashboardCache && (now - dashboardCacheTime < CACHE_DURATION)) {
    console.log('[ERP] 📦 Using cached dashboard data');
    renderDashboard(dashboardCache);
    return;
  }
  
  // Fetch fresh data...
  dashboardCache = calculatedMetrics;
  dashboardCacheTime = now;
}
```

**3. Batch Operations**
```javascript
// Batch insert products in chunks of 100
const BATCH_SIZE = 100;

for (let i = 0; i < newProducts.length; i += BATCH_SIZE) {
  const batch = newProducts.slice(i, i + BATCH_SIZE);
  
  const { error } = await supabaseClient
    .from('productos')
    .insert(batch);
  
  if (error) console.error(`Batch ${i / BATCH_SIZE + 1} failed:`, error);
}
```

### Database Query Optimization

**1. Select Only Required Columns**
```javascript
// Good: Select specific columns
const { data } = await supabaseClient
  .from('productos')
  .select('id, nombre, stock, precio, stock_minimo')
  .eq('activo', true);

// Avoid: SELECT *
// Only use when all columns are needed
```

**2. Use Indexes**
```sql
-- Indexes already exist in schema:
CREATE INDEX idx_productos_categoria ON productos(categoria_id);
CREATE INDEX idx_productos_marca_vehiculo ON productos(marca_vehiculo);
CREATE INDEX idx_productos_sku ON productos(sku);
CREATE INDEX idx_productos_nombre_trgm ON productos USING gin(nombre gin_trgm_ops);
```

**3. Pagination for Large Datasets**
```javascript
// For future expansion: paginate inventory table
const PAGE_SIZE = 50;

async function loadInventoryPage(page = 0) {
  const { data, error } = await supabaseClient
    .from('productos')
    .select('*')
    .order('id', { ascending: false })
    .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
  
  return data;
}
```

---

## Security Considerations

### Row Level Security (RLS)

**Productos Table:**
```sql
-- Public read access for active products (clients)
CREATE POLICY "Public read active products" ON productos 
FOR SELECT TO anon, authenticated 
USING (activo = true);

-- Authenticated write access (employees)
CREATE POLICY "Authenticated write products" ON productos 
FOR ALL TO authenticated 
USING (true) WITH CHECK (true);
```

**Productos_Costos Table:**
```sql
-- Private table: wholesale costs visible only to authenticated
CREATE POLICY "View costs authenticated" ON productos_costos 
FOR SELECT TO authenticated 
USING (true);

CREATE POLICY "Manage costs authenticated" ON productos_costos 
FOR ALL TO authenticated 
USING (true) WITH CHECK (true);
```

### Data Sanitization

```javascript
function sanitizeProductInput(input) {
  return {
    nombre: input.nombre.trim(),
    numero_parte: input.numero_parte.trim().toUpperCase(),
    precio: Math.max(0, Number(input.precio)),
    stock: Math.max(0, Math.floor(Number(input.stock))),
    // Prevent XSS in text fields
    descripcion: input.descripcion?.trim().substring(0, 1000) || ''
  };
}
```

### Input Validation

```javascript
function validateExcelRow(row, rowIndex) {
  const errors = [];
  
  // Required fields
  if (!row.SKU) errors.push(`Row ${rowIndex}: SKU required`);
  if (!row.Nombre) errors.push(`Row ${rowIndex}: Nombre required`);
  
  // Data types
  if (isNaN(row.Cantidad)) errors.push(`Row ${rowIndex}: Cantidad must be number`);
  if (isNaN(row.Precio_Venta_Publico)) errors.push(`Row ${rowIndex}: Precio invalid`);
  
  // Business rules
  if (row.Precio_Venta_Publico < 0) errors.push(`Row ${rowIndex}: Negative price`);
  if (row.Cantidad < 0) errors.push(`Row ${rowIndex}: Negative stock`);
  
  return errors;
}
```

---

## Testing Strategy

### Unit Tests (Vitest)

```javascript
// dashboard-calculations.test.js
import { describe, it, expect } from 'vitest';
import { calculateDashboardMetrics } from './inventory-excel.js';

describe('Dashboard Calculations', () => {
  it('should calculate total investment correctly', () => {
    const products = [
      { id: 1, stock: 10, precio_compra: 100 },
      { id: 2, stock: 5, precio_compra: 50 }
    ];
    
    const metrics = calculateDashboardMetrics(products);
    
    expect(metrics.inversionAcumulada).toBe(1250); // 10*100 + 5*50
  });
  
  it('should handle zero investment for ROI calculation', () => {
    const products = [];
    
    const metrics = calculateDashboardMetrics(products);
    
    expect(metrics.roi).toBe(0);
  });
  
  it('should count low stock products correctly', () => {
    const products = [
      { id: 1, stock: 3, stock_minimo: 5 },
      { id: 2, stock: 10, stock_minimo: 5 },
      { id: 3, stock: 5, stock_minimo: 5 }
    ];
    
    const metrics = calculateDashboardMetrics(products);
    
    expect(metrics.piezasStockBajo).toBe(2); // IDs 1 and 3
  });
});
```

### Integration Tests

```javascript
// excel-import.integration.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDatabase } from './test-utils';

describe('Excel Import Integration', () => {
  let testDb;
  
  beforeEach(async () => {
    testDb = await createTestDatabase();
  });
  
  it('should insert new products and costs', async () => {
    const excelData = [{
      SKU: 'TEST-001',
      Nombre: 'Test Product',
      Cantidad: 10,
      Precio_Compra_Mayorista: 50,
      Precio_Venta_Publico: 75
    }];
    
    await importExcelData(excelData, testDb);
    
    const product = await testDb
      .from('productos')
      .select('*, productos_costos(*)')
      .eq('numero_parte', 'TEST-001')
      .single();
    
    expect(product.nombre).toBe('Test Product');
    expect(product.stock).toBe(10);
    expect(product.productos_costos.precio_compra_mayorista).toBe(50);
  });
  
  it('should update existing products by SKU', async () => {
    // Setup: create existing product
    await testDb.from('productos').insert({
      numero_parte: 'EXISTING-001',
      nombre: 'Existing Product',
      stock: 5,
      precio: 100
    });
    
    // Import update
    const excelData = [{
      SKU: 'EXISTING-001',
      Nombre: 'Existing Product',
      Cantidad: 10,
      Precio_Venta_Publico: 120
    }];
    
    await importExcelData(excelData, testDb);
    
    const product = await testDb
      .from('productos')
      .select('*')
      .eq('numero_parte', 'EXISTING-001')
      .single();
    
    expect(product.stock).toBe(15); // 5 + 10
    expect(product.precio).toBe(120);
  });
});
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Dashboard Total Count Accuracy

*For any* set of active products in the database, the dashboard's total products count SHALL equal the number of products where `activo = true`.

**Validates: Requirements 1.1**

### Property 2: Stock Total Accumulation

*For any* collection of products with stock values, the dashboard's total stock units SHALL equal the sum of all individual `stock` values.

**Validates: Requirements 1.2**

### Property 3: Investment Calculation Correctness

*For any* set of products with associated wholesale costs, the calculated investment SHALL equal the sum of `(precio_compra_mayorista × stock)` for each product.

**Validates: Requirements 1.3**

### Property 4: Commercial Value Calculation

*For any* product dataset, the commercial value SHALL equal the sum of `(precio_venta × stock)` for all products.

**Validates: Requirements 1.4**

### Property 5: Margin Derivation

*For any* calculated investment and commercial value pair, the profit margin SHALL equal `commercial_value - investment`.

**Validates: Requirements 1.5**

### Property 6: ROI Formula Consistency

*For any* margin and investment values where investment > 0, ROI SHALL equal `(margin / investment) × 100`. When investment = 0, ROI SHALL equal 0.

**Validates: Requirements 1.6**

### Property 7: Low Stock Filter Accuracy

*For any* product collection, the count of low stock items SHALL equal the number of products where `stock ≤ stock_minimo`.

**Validates: Requirements 1.7**

### Property 8: Dashboard Rendering Completeness

*For any* valid dashboard data object, the rendered output SHALL contain exactly 6 metric cards with appropriate icons and formatted currency values.

**Validates: Requirements 1.9**

### Property 9: Low Stock Button Visibility

*For any* dashboard state, the low stock detail button SHALL be present if and only if `piezasStockBajo > 0`.

**Validates: Requirements 1.10**

### Property 10: Excel Template Structure

*For any* invocation of template generation, the produced Excel file SHALL contain exactly 5 rows and all 12 required columns: SKU, Nombre, Marca_Pieza, Categoria_ID, Marca_Vehiculo, Modelo_Vehiculo, Anos_Compatible, Cantidad, Precio_Compra_Mayorista, Precio_Venta_Publico, Imagen_URL, Descripcion.

**Validates: Requirements 2.2, 2.3**

### Property 11: Excel Parsing Round-Trip

*For any* valid Excel file with product data, parsing SHALL convert the data to JSON array format preserving all column values.

**Validates: Requirements 2.4, 2.5**

### Property 12: SKU Classification Accuracy

*For any* Excel row with a SKU value, the system SHALL classify it as "NEW" if the SKU does not exist in the database, or "UPDATE" if it does exist, based on case-insensitive SKU matching.

**Validates: Requirements 2.7**

### Property 13: Import Summary Calculation

*For any* import dataset, the preview summary counts SHALL accurately reflect the number of NEW rows, UPDATE rows, total investment `sum(precio_compra × cantidad)`, and total potential profit `sum((precio_venta - precio_compra) × cantidad)`.

**Validates: Requirements 2.8**

### Property 14: Preview Rendering Completeness

*For any* product in the import preview, the rendered row SHALL display SKU, name, stock changes (old → new for updates or new value for inserts), purchase price, sale price, and calculated margin.

**Validates: Requirements 2.9**

### Property 15: Inventory Table Sort Order

*For any* product dataset loaded into the inventory table, products SHALL be ordered by `id` in descending order.

**Validates: Requirements 3.1**

### Property 16: Inventory Row Completeness

*For any* product in the inventory table, the rendered row SHALL include product image, name, SKU, current stock, wholesale price, retail price, and calculated margin.

**Validates: Requirements 3.2**

### Property 17: Margin Calculation Formula

*For any* product with retail price and wholesale price, the displayed margin SHALL equal `precio_venta - precio_compra`.

**Validates: Requirements 3.3**

### Property 18: Low Stock Highlighting

*For any* product in the inventory table, orange highlighting and warning icon SHALL be present if and only if `stock ≤ stock_minimo`.

**Validates: Requirements 3.4**

### Property 19: Search Filter Accuracy

*For any* search term input, the filtered inventory results SHALL include only products where the search term (case-insensitive) appears in `nombre`, `numero_parte`, or `marca_vehiculo`.

**Validates: Requirements 3.5**

### Property 20: Edit Form Population Completeness

*For any* product selected for editing, all form fields SHALL be populated with the current product data including nombre, numero_parte, categoria_id, marca_vehiculo, modelo_vehiculo, anos_compatible, stock, wholesale price, retail price, imagen_url, and descripcion.

**Validates: Requirements 3.7**

### Property 21: Real-Time Margin Calculation

*For any* price change in edit or new product forms, the displayed margin SHALL immediately recalculate as `precio_venta - precio_compra` and percentage as `((precio_venta - precio_compra) / precio_compra) × 100`.

**Validates: Requirements 3.8, 4.3**

### Property 22: Soft Delete Preservation

*For any* product deletion operation, the product record SHALL remain in the database with `activo = false` rather than being removed.

**Validates: Requirements 3.11**

### Property 23: Margin Color Coding

*For any* calculated margin value, the display color SHALL be purple if margin > 0, and red if margin ≤ 0.

**Validates: Requirements 4.4**

### Property 24: Required Field Validation

*For any* new product submission, validation SHALL prevent submission if any required field (nombre, numero_parte, categoria_id, marca_vehiculo, precio, stock) is missing or invalid.

**Validates: Requirements 4.5**

### Property 25: Role-Based UI Visibility

*For any* user with currentRole as 'empleado' or 'admin_refaccionaria', ERP UI components SHALL be visible. For any user with currentRole as 'cliente' or null, ERP UI components SHALL be hidden.

**Validates: Requirements 5.2, 5.3**

### Property 26: Unauthorized Access Prevention

*For any* ERP function invocation by a user without 'empleado' or 'admin_refaccionaria' role, the system SHALL display a warning message and prevent the operation from executing.

**Validates: Requirements 5.4**

---

## Deployment Checklist

### Pre-Deployment

- [ ] SheetJS CDN script added to `index.html` `<head>`
- [ ] `inventory-excel.js` module created with all exported functions
- [ ] Module imported and exposed on `window.ERPModule`
- [ ] ERP modal structure added to `index.html`
- [ ] Edit product modal added to `index.html`
- [ ] New product form enhanced with wholesale price field
- [ ] `auth.js` updated with `cambiarRolTemporal` function
- [ ] `auth.js` `updateAdminPanel` modified for ERP loading
- [ ] CSS styles added for modal, tabs, metrics, tables
- [ ] All console log prefixes use `[ERP]` format

### Testing

- [ ] Dashboard loads with correct 6 metrics
- [ ] Excel template downloads with 5 sample rows
- [ ] Excel import processes NEW and UPDATE operations
- [ ] Preview table shows accurate before/after stock values
- [ ] Import confirmation creates records in all 4 tables
- [ ] Inventory table displays with search functionality
- [ ] Edit modal opens with pre-populated data
- [ ] Margin calculator updates in real-time
- [ ] Soft delete sets `activo = false`
- [ ] Role changes show/hide ERP UI appropriately
- [ ] Toast notifications appear for all operations
- [ ] Loading states prevent duplicate actions
- [ ] Error messages display for database failures

### Post-Deployment

- [ ] Verify RLS policies on `productos_costos` table
- [ ] Test with production Supabase instance
- [ ] Confirm public catalog reflects import changes
- [ ] Monitor console for errors during first imports
- [ ] Validate dashboard metrics against manual calculations
- [ ] Test on mobile viewport for responsive behavior
- [ ] Verify role-based access with multiple user accounts

---

## Future Enhancements (Out of Scope for Phase 3)

- **Multi-Refaccionaria Support:** Enable multiple stores with isolated inventories
- **Barcode Scanning:** Camera-based SKU entry for mobile devices
- **Automated Reorder Alerts:** Email notifications when stock reaches critical levels
- **Supplier Management:** Track multiple suppliers with price comparison
- **Sales Analytics:** Revenue reports, best-selling products, seasonal trends
- **CSV Import:** Alternative to Excel for Linux/command-line workflows
- **Image Upload:** Direct file upload instead of URL-only
- **Batch Editing:** Select multiple products for simultaneous updates
- **Audit Log Viewer:** UI for browsing `movimientos_inventario` history
- **Export to Excel:** Download current inventory as spreadsheet

---

## References

### External Documentation
- [SheetJS Documentation](https://docs.sheetjs.com/) - Excel file processing
- [Supabase JavaScript SDK](https://supabase.com/docs/reference/javascript/introduction) - Database operations
- [Font Awesome Icons](https://fontawesome.com/icons) - Icon library reference

### Internal Modules
- `app.js` - Core application state and Supabase client
- `auth.js` - Authentication and role management
- `cart.js` - Shopping cart with stock validation
- `customer-profile.js` - User garage and locations
- `styles.css` - Glassmorphism UI framework

### Database Schema
- `supabase_schema.sql` - Complete schema with triggers, RLS policies, and sample data
- Tables: `productos`, `productos_costos`, `categorias`, `movimientos_inventario`, `lotes_importacion_excel`, `profiles`

---

## Glossary

- **ERP** - Enterprise Resource Planning; inventory management system
- **SKU** - Stock Keeping Unit; unique product identifier (`numero_parte`)
- **Wholesale Price** - Cost paid to supplier (`precio_compra_mayorista`)
- **Retail Price** - Public sale price (`precio`)
- **Margin** - Profit per unit (retail - wholesale)
- **ROI** - Return on Investment percentage
- **Soft Delete** - Setting `activo = false` instead of removing record
- **UPSERT** - Insert if new, update if exists (Supabase pattern)
- **RLS** - Row Level Security (Supabase/PostgreSQL feature)
- **Glassmorphism** - UI design style with transparency and blur effects
- **SheetJS** - JavaScript library for Excel file manipulation
- **Toast Notification** - Temporary popup message for user feedback
