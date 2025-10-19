const mongoose = require('mongoose');

const PackageSchema = new mongoose.Schema({
    network: {
        type: String,
        required: true,
        enum: ['MTN', 'VODAFONE', 'AIRTELTIGO'],
        default: 'MTN',
    },
    volume_mb: {
        type: Number,
        required: true,
        min: 1,
    },
    price_ghs: {
        type: Number,
        required: true,
        min: 0.01,
    },
    cost_price_ghs: {
        type: Number,
        required: true,
        min: 0,
    },
    is_active: {
        type: Boolean,
        default: true,
    }
}, { timestamps: true });

PackageSchema.virtual('price_pesewas').get(function() {
    return Math.round(this.price_ghs * 100);
});

module.exports = mongoose.model('Package', PackageSchema);