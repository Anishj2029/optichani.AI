const express = require("express");
const { listShipments, getShipment, listVendors, listEvents } = require("../controllers/dataController");

const router = express.Router();

router.get("/shipments", listShipments);
router.get("/shipments/:id", getShipment);
router.get("/vendors", listVendors);
router.get("/events", listEvents);

module.exports = router;
