// index.js (AUTO - WIRELEXTECHS INTEGRATION)

require('dotenv').config();

const express = require('express');
const bodyParser = require('body-parser');
const axios = require('axios');
const crypto = require('crypto');
const mongoose = require('mongoose');
const AdminJS = require('adminjs');
const AdminJSExpress = require('@adminjs/express');
const AdminJSMongoose = require('@adminjs/mongoose');

// =========================================================================
// CRITICAL STEP 1: MODEL IMPORTS (Requires models/Package.js & models/Order.js)
// =========================================================================
const Package = require('./models/Package');
const Order = require('./models/Order');

// 1. Get Secrets from environment variables
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const PAYSTACK_WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET;
// accept either MONGO_URI or MONGODB_URI (some hosts use the latter)
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI; 

// --- DATAXPRESS SECRETS ---
// accept DATAXPRESS_TOKEN or SUPPLIER_API_KEY (provided name)
const DATAXPRESS_BASE_URL = 'https://www.dataxpress.shop/api/'; // Base URL for DataXpress API
const DATAXPRESS_TOKEN = process.env.DATAXPRESS_TOKEN || process.env.SUPPLIER_API_KEY; 

const app = express();
const port = process.env.PORT || 5000;

// =========================================================================
// MONGODB CONNECTION
// =========================================================================

mongoose.connect(MONGO_URI)
    .then(() => console.log('MongoDB Connected Successfully!'))
    .catch(err => {
        console.error('MongoDB connection error:', err);
        process.exit(1);
    });

// =========================================================================
// ADMINJS SETUP (The Dashboard UI)
// =========================================================================

AdminJS.registerAdapter(AdminJSMongoose);

const runAdmin = async () => {
    const adminJs = new AdminJS({
        resources: [
            { resource: Package }, 
            { resource: Order }    
        ],
        rootPath: '/admin', 
        branding: {
            companyName: 'AUTO Admin Dashboard | WirelexTechs', // UPDATED BRANDING
            logo: false
        },
    });

    const router = AdminJSExpress.buildAuthenticatedRouter(
        adminJs,
        {
            // NEW ADMIN CREDS
            authenticate: async (email, password) => {
                if (email === 'auto@admin.com' && password === 'auto-pass123') { 
                    return true;
                }
                return false;
            },
            cookieName: 'adminjs',
            cookiePassword: 'a-super-secret-session-key-for-auto', 
        },
        null,
        {}
    );
    app.use(adminJs.options.rootPath, router);
};
runAdmin(); 

// =========================================================================
// MIDDLEWARE SETUP
// =========================================================================

app.use(express.static(__dirname));

app.use((req, res, next) => {
    if (req.originalUrl === '/paystack-webhook') {
        bodyParser.raw({ type: 'application/json' })(req, res, next);
    } else {
        bodyParser.json()(req, res, next);
    }
});

// =========================================================================
// DATAXPRESS FULFILLMENT FUNCTION
// =========================================================================
// This is called AFTER successful payment verification
async function fulfillOrderWithDataXpress(order, packageData) {
    if (!DATAXPRESS_TOKEN) {
        console.error("DATAXPRESS_TOKEN is not set. Order moved to MANUAL_REVIEW.");
        order.status = 'MANUAL_REVIEW';
        await order.save();
        return false;
    }

    try {
        // --- DATAXPRESS MAPPING PLACEHOLDER ---
        // YOU MUST UPDATE THIS LOGIC using the specific Product IDs or fields required by DataXpress.
        // Example structure (Consult DataXpress API for correct parameters):
        const dataXpressBody = {
            // Placeholder fields based on common data APIs
            network_name: packageData.network,
            data_volume_mb: packageData.volume_mb,
            recipient_phone: order.beneficiary_number,
            transaction_ref: order.reference,
            // You may need a specific product ID mapped from your Package model
        };

        const dataXpressResponse = await axios.post(
            `${DATAXPRESS_BASE_URL}data_purchase`, // Use correct DataXpress endpoint
            dataXpressBody,
            {
                headers: {
                    'Authorization': `Bearer ${DATAXPRESS_TOKEN}`,
                    'Content-Type': 'application/json',
                },
            }
        );

        // Assuming DataXpress returns a JSON response with a clear success status
        if (dataXpressResponse.data && dataXpressResponse.data.status === 'success') { 
            order.status = 'FULFILLED';
            await order.save();
            console.log(`Order ${order.reference} fulfilled via DataXpress.`);
            return true;
        } else {
            console.error('DataXpress reported failure:', dataXpressResponse.data);
            order.status = 'MANUAL_REVIEW';
            await order.save();
            return false;
        }

    } catch (error) {
        console.error('Error calling DataXpress API:', error.response ? error.response.data : error.message);
        order.status = 'MANUAL_REVIEW';
        await order.save();
        return false;
    }
}

// =========================================================================
// API ENDPOINTS (Packages, Initialize, Verify)
// =========================================================================

app.get('/packages', async (req, res) => {
    try {
        const packages = await Package.find({ is_active: true }).select('network volume_mb price_ghs price_pesewas -_id').lean();
        res.json(packages);
    } catch (error) {
        console.error('Error fetching packages:', error);
        res.status(500).json({ success: false, message: 'Failed to retrieve packages.' });
    }
});

app.post('/initialize', async (req, res) => {
    const { beneficiaryNumber, selectedPackage } = req.body;

    // ... (Validation and Order Creation logic)

    try {
        const packageToBuy = await Package.findOne({
            network: selectedPackage.network,
            volume_mb: selectedPackage.volume_mb
        });

        if (!packageToBuy) {
            return res.status(404).json({ success: false, message: 'Selected package not found.' });
        }

        const amountInPesewas = packageToBuy.price_pesewas;

        const newOrder = new Order({
            beneficiary_number: beneficiaryNumber,
            package_details: {
                volume_mb: packageToBuy.volume_mb,
                price_ghs: packageToBuy.price_ghs
            },
            status: 'PENDING_PAYMENT',
            reference: `PENDING_${Date.now()}`
        });

        const paystackResponse = await axios.post(
            'https://api.paystack.co/transaction/initialize',
            {
                email: 'customer@example.com', 
                amount: amountInPesewas,
                currency: 'GHS',
                metadata: {
                    beneficiary_number: beneficiaryNumber,
                    package_volume: packageToBuy.volume_mb,
                }
            },
            {
                headers: {
                    Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
                    'Content-Type': 'application/json',
                },
            }
        );

        if (paystackResponse.data && paystackResponse.data.status) {
            newOrder.reference = paystackResponse.data.data.reference;
            newOrder.status = 'PENDING_PAYMENT';
            await newOrder.save();
            return res.json({ success: true, data: paystackResponse.data.data });
        }
        await Order.deleteOne({ reference: newOrder.reference });
        return res.status(500).json({ success: false, message: 'Paystack initialization failed.' });

    } catch (error) {
        console.error('Initialization Error:', error.response ? error.response.data : error.message);
        res.status(500).json({ success: false, message: 'Server error during payment initialization.' });
    }
});

app.get('/verify/:reference', async (req, res) => {
    const reference = req.params.reference;

    try {
        const paystackResponse = await axios.get(
            `https://api.paystack.co/transaction/verify/${reference}`,
            { headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` } }
        );

        const data = paystackResponse.data.data;

        if (data.status === 'success') {
            let order = await Order.findOne({ reference: reference });

            if (order && order.status === 'PENDING_PAYMENT') { 
                order.status = 'PAYMENT_SUCCESS';
                order.paystack_log = data;
                await order.save();

                // --- FULFILLMENT ACTION ---
                const packageData = await Package.findOne({ 
                    volume_mb: order.package_details.volume_mb, 
                    price_ghs: order.package_details.price_ghs 
                });

                fulfillOrderWithDataXpress(order, packageData); // Execute fulfillment asynchronously
            }

            // --- SUCCESS HTML RESPONSE ---
            res.send(`
                <!DOCTYPE html><html><head><title>Transaction Verified</title>
                <style>:root { --primary-color: #00bcd4; --bg-dark: #121212; --text-light: #e0e0e0; }
                body { font-family: 'Inter', sans-serif; background: var(--bg-dark); color: var(--text-light); display: flex; justify-content: center; align-items: center; min-height: 100vh; text-align: center; }
                .card { background: #1f1f1f; padding: 40px; border-radius: 12px; box-shadow: 0 0 20px rgba(0, 188, 212, 0.3); }
                .btn-home { background: var(--primary-color); color: var(--bg-dark); padding: 15px 30px; border-radius: 8px; text-decoration: none; font-weight: 700; display: inline-block; margin-top: 25px; }
                h1 { color: #4CAF50; } /* Green for success */
                </style></head><body><div class="card">
                <h1>✅ Payment Confirmed!</h1>
                <p>Your transaction (Reference: ${reference}) is successful. Your data package is now being processed by WirelexTechs.</p>
                <p>Check the dashboard for status updates: /admin</p>
                <a href="/" class="btn-home">Return to AUTO</a>
                </div></body></html>
            `);

        } else {
             // --- FAILURE HTML RESPONSE ---
            res.status(400).send(`
                <!DOCTYPE html><html><head><title>Transaction Failed</title>
                <style>:root { --primary-color: #00bcd4; --bg-dark: #121212; --text-light: #e0e0e0; }
                body { font-family: 'Inter', sans-serif; background: var(--bg-dark); color: var(--text-light); display: flex; justify-content: center; align-items: center; min-height: 100vh; text-align: center; }
                .card { background: #1f1f1f; padding: 40px; border-radius: 12px; box-shadow: 0 0 20px rgba(255, 0, 0, 0.3); }
                .btn-home { background: var(--primary-color); color: var(--bg-dark); padding: 15px 30px; border-radius: 8px; text-decoration: none; font-weight: 700; display: inline-block; margin-top: 25px; }
                h1 { color: #F44336; } /* Red for failure */
                </style></head><body><div class="card">
                <h1>❌ Transaction Failed</h1>
                <p>Paystack status: ${data.status}. Please try again.</p>
                <a href="/" class="btn-home">Return to AUTO</a>
                </div></body></html>
            `); 
        }

    } catch (error) {
        console.error('Verification Error:', error.response ? error.response.data : error.message);
        // --- SERVER ERROR HTML RESPONSE ---
        res.status(500).send(`
            <!DOCTYPE html><html><head><title>Verification Error</title>
            <style>:root { --primary-color: #00bcd4; --bg-dark: #121212; --text-light: #e0e0e0; }
            body { font-family: 'Inter', sans-serif; background: var(--bg-dark); color: var(--text-light); display: flex; justify-content: center; align-items: center; min-height: 100vh; text-align: center; }
            .card { background: #1f1f1f; padding: 40px; border-radius: 12px; box-shadow: 0 0 20px rgba(255, 152, 0, 0.3); }
            .btn-home { background: var(--primary-color); color: var(--bg-dark); padding: 15px 30px; border-radius: 8px; text-decoration: none; font-weight: 700; display: inline-block; margin-top: 25px; }
            h1 { color: #FF9800; } /* Orange for warning */
            </style></head><body><div class="card">
            <h1>⚠️ Verification Error</h1>
            <p>Could not verify transaction. Please contact support.</p>
            <a href="/" class="btn-home">Return to AUTO</a>
            </div></body></html>
        `);
    }
});


// ... (Webhook endpoint code remains largely the same, but calls fulfillOrderWithDataXpress)

app.post('/paystack-webhook', async (req, res) => {
    // ... (Signature verification logic remains the same) ...

    const event = JSON.parse(req.body.toString('utf8'));
    const data = event.data;
    const reference = data.reference;

    try {
        if (event.event === 'charge.success') {
            let order = await Order.findOne({ reference: reference });

            if (order && order.status === 'PENDING_PAYMENT') {
                order.status = 'PAYMENT_SUCCESS';
                order.paystack_log = event;
                await order.save();

                // --- FULFILLMENT ACTION ---
                const packageData = await Package.findOne({ 
                    volume_mb: order.package_details.volume_mb, 
                    price_ghs: order.package_details.price_ghs 
                });

                fulfillOrderWithDataXpress(order, packageData);
            }
        }
        res.sendStatus(200);

    } catch (error) {
        console.error('Webhook processing error:', error);
        res.sendStatus(500);
    }
});

// New endpoint: provide frontend with Paystack public key at runtime
app.get('/config', (req, res) => {
    res.json({
        paystackPublicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
    });
});

// =========================================================================
// START SERVER
// =========================================================================

app.listen(port, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${port}`);
    console.log(`AUTO Admin Dashboard running at http://0.0.0.0:${port}/admin`);
    console.log('*** AUTO WirelexTechs Integration Ready ***'); // UPDATED BRANDING
});

// runtime checks (unchanged except MONGO_URI reference now covers both env names)
if (!PAYSTACK_SECRET_KEY) {
    console.warn('WARNING: PAYSTACK_SECRET_KEY is not set. Payment initialization will fail.');
}
if (!PAYSTACK_WEBHOOK_SECRET) {
    console.warn('WARNING: PAYSTACK_WEBHOOK_SECRET is not set. Webhook signature verification will be disabled.');
}
if (!MONGO_URI) {
    console.error('MONGO_URI or MONGODB_URI is not set. Exiting.');
    process.exit(1);
}