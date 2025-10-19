const mongoose = require('mongoose');

const OrderSchema = new mongoose.Schema({
    reference: {
        type: String,
        required: true,
        unique: true,
        index: true,
    },
    beneficiary_number: {
        type: String,
        required: true,
        trim: true,
        minlength: 7,
    },
    package_details: {
        volume_mb: { type: Number, required: true, min: 1 },
        price_ghs: { type: Number, required: true, min: 0 },
    },
    status: {
        type: String,
        enum: ['PENDING_PAYMENT', 'PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'FULFILLED', 'MANUAL_REVIEW'],
        default: 'PENDING_PAYMENT',
    },
    paystack_log: {
        type: mongoose.Schema.Types.Mixed,
        required: false,
    },
}, { timestamps: true });

// Ensure reference exists before save (fallback)
OrderSchema.pre('validate', function(next) {
    if (!this.reference) {
        this.reference = `PENDING_${Date.now()}`;
    }
    next();
});

module.exports = mongoose.model('Order', OrderSchema);