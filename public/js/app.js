// Global objects
const leafletMap = L.map('leaflet-map').setView([63.4206897, 10.4372859], 16);
let requestInterval;
let flipped = false;
let targetURL = localStorage.getItem('targetUrl');/* === "" ?
    "coap://californium.eclipseprojects.io/echo/cali.Ali.nRF9160" :
    localStorage.getItem('targetUrl');*/

let intervalTimer = null;
let lastTime = '';
let markers = [];
const markerStackSize = 10;
let circle = null;
let latestPositionMarker = null; // Track the latest position marker separately

const defaultTitle = 'nRF91 Simple Tracker'


// Setup the map
leafletMap.addLayer(L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
	attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
	subdomains: 'abcd',
	maxZoom: 19,
}));

[[63.4206897, 10.4372859], [59.919378, 10.686381]].forEach(latlng => {
	L.marker(latlng, {
		icon: L.icon({
			iconUrl: '/images/nordic_logo_small.png',
			iconSize: [20, 20],
			iconAnchor: [10, 20]
		})
	}).addTo(leafletMap);
})

leafletMap.on('popupopen', function(ev) {
	resetAccuracyCircle();

	const radius = ev.popup._content.split("Accuracy: ")[1].split(" ")[0];
	circle = L.circle(ev.popup._latlng, {radius: radius}).addTo(leafletMap);
});

leafletMap.on('popupclose', () => resetAccuracyCircle());

function resetAccuracyCircle(){
	if (circle !== null) {
		leafletMap.removeLayer(circle);
		circle = null;
	}
}

function stopPolling(){
    if (intervalTimer !== null) {
        clearInterval(intervalTimer);
        intervalTimer = null;
    }
    
    // Disconnect from MQTT broker
    $.ajax({
        type: "POST",
        url: "/data/disconnect",
        dataType: 'json',
        success: response => {
            console.log("MQTT disconnected:", response);
        },
        error: e => {
            console.error("Error disconnecting from MQTT:", e);
        }
    });
    
    $("#connectionBtn").attr('data-connection-status', 'false');
    $("#connectionBtn").text("Connect");
}

function clearMarkers() {
	// Remove all historical markers
	markers.forEach(marker => leafletMap.removeLayer(marker));
	markers = [];
	
	// Remove the latest position marker if it exists
	if (latestPositionMarker) {
		leafletMap.removeLayer(latestPositionMarker);
		latestPositionMarker = null;
	}
	
	lastTime = '';
}

function clearMarker(markerToDelete) {
	leafletMap.removeLayer(markerToDelete);
	markers = markers.filter(marker => marker !== markerToDelete);
}

// Show toast message
function showToast(title, subtitle, content, type, delay) {
	$.toast({ title, subtitle, content, type, delay });
}



function initPolling() {
    stopPolling();
    if (!checkValidURL(targetURL)) {
        console.warn('Invalid target URL');
        return;
    }

    $("#connectionBtn").text("Connecting...");
    $("#connectionBtn").attr('data-connection-status', 'true');

    // Connect to MQTT broker first
    $.ajax({
        type: "POST",
        url: "/data",
        data: JSON.stringify({targetURL}),
        contentType: 'application/json',
        dataType: 'json',
        timeout: 15000,  // Increase timeout to allow for MQTT connection
        success: response => {
            console.log("MQTT connection established:", response);
            $("#connectionBtn").text("Connected");
            
            // Start polling for data updates
            intervalTimer = setInterval(() => {
                getData();
            }, 4000);
        },
        error: e => {
            console.error("MQTT Connection Error:", e);
            let errorMsg = "Connection Failed, Ensure MQTT target is correct and try to connect again.";
            
            // Provide more specific error messages based on the error status
            if (e.status === 400) {
                errorMsg = "Invalid MQTT URL format. Please use format: mqtt://host:port or mqtts://host:port";
            } else if (e.status === 408) {
                errorMsg = "Timeout waiting for MQTT connection. Check if your MQTT server is accessible.";
            } else if (e.status === 500) {
                errorMsg = "MQTT connection error. Check server logs for details.";
            } else if (e.status === 0) {
                errorMsg = "Network error. Could not connect to the server. Check your connection and the MQTT server address.";
            }
            
            showToast("MQTT Connection Error",
                '',
                errorMsg,
                'Error',
                10000,
            );

            stopPolling();
        }
    });
}

function getData() {
	// First connect to MQTT if not already connected
	if ($('#connectionBtn').attr('data-connection-status') !== 'true') {
		return; // Not connected, don't try to get data
	}
	
	// Use GET request to fetch the latest data from the MQTT connection
	$.ajax({
		type : "GET",
		url : "/data",
		dataType: 'json',
		timeout : 15000,  // Increase timeout to 15 seconds
		success: response => {
			// Only update if we received actual data (not just a connection message)
			if (response && response.latlng && Array.isArray(response.latlng) && response.acc !== undefined && response.time) {
				$("#connectionBtn").text("Connected");
				
				// Check if position has changed or if it's been a while since last update
				const positionChanged = lastTime !== response.time || 
					!latestPositionMarker || 
					!response.latlng || // Check if response.latlng exists
					!Array.isArray(response.latlng) || // Check if response.latlng is an array
					latestPositionMarker.getLatLng().lat !== parseFloat(response.latlng[0]) || 
					latestPositionMarker.getLatLng().lng !== parseFloat(response.latlng[1]);
				
				if (positionChanged) {
					const temp = new Date(response.time);
					const timestamp = new Date(Date.UTC(temp.getFullYear(), temp.getMonth(), temp.getDate(), temp.getHours(), temp.getMinutes(), temp.getSeconds()));
		
					lastTime = response.time;
					
					// Update or create the latest position marker
					if (latestPositionMarker) {
						// Update existing marker
						latestPositionMarker.setLatLng(response.latlng);
						latestPositionMarker.closePopup(); // Close popup if open
						latestPositionMarker.bindPopup("Lat: " + response.latlng[0] + " Lng: " + response.latlng[1] +
									"<br>Time: " + timestamp + 
									"<br>Accuracy: " + response.acc + " m");
					} else {
						// Create new marker for the latest position
						latestPositionMarker = L.marker(response.latlng, {
							icon: L.icon({
								iconUrl: '/images/icons8-location-50.png',
								iconSize: [34, 34],
								iconAnchor: [17, 17]
							})
						})
							.addTo(leafletMap)
							.bindPopup("Lat: " + response.latlng[0] + " Lng: " + response.latlng[1] +
										"<br>Time: " + timestamp + 
										"<br>Accuracy: " + response.acc + " m");
					}
					
					// Add a historical marker to the markers array
					const historicalMarker = L.marker(response.latlng, {
						icon: L.icon({
							iconUrl: '/images/icons8-location-50.png', // Using the same icon but smaller
							iconSize: [18, 18], // Smaller icon for history
							iconAnchor: [9, 9]
						})
					})
						.addTo(leafletMap)
						.bindPopup("Historical: Lat: " + response.latlng[0] + " Lng: " + response.latlng[1] +
									"<br>Time: " + timestamp + 
									"<br>Accuracy: " + response.acc + " m");
					
					markers.push(historicalMarker);
					
					// Update map view to latest position
					leafletMap.setView(response.latlng);
					
					// Maintain the maximum number of historical markers
					if (markers.length > markerStackSize) {
						const markerToRemove = markers.shift(); // Remove the oldest marker
						leafletMap.removeLayer(markerToRemove);
					}
				}
			}
		},
		error:  e => {
			console.error("Error getting MQTT data:", e);
			let errorMsg = "Error getting MQTT data.";
			
			// Provide more specific error messages based on the error status
			if (e.status === 400) {
				errorMsg = "Invalid MQTT URL format. Please use format: mqtt://host:port or mqtts://host:port";
			} else if (e.status === 408) {
				errorMsg = "Timeout waiting for MQTT data. Check if your MQTT server is accessible and publishing data.";
			} else if (e.status === 500) {
				errorMsg = "MQTT connection error. Check server logs for details.";
			} else if (e.status === 0) {
				errorMsg = "Network error. Could not connect to the server. Check your connection and the MQTT server address.";
			} else if (e.status === 204) {
				// No data yet is not an error, just no data to show
				console.log("No data received yet from MQTT broker");
			}
			
			// Only show toast for actual errors, not for "no data yet"
			if (e.status !== 204) {
				showToast("MQTT Data Error",
					'',
					errorMsg,
					'Error',
					10000,
				);
			}
			
			// For data retrieval errors, don't stop polling - keep trying
			// Only stop polling for connection-level issues
			if (e.status === 400 || e.status === 0) { // Invalid URL or network error
				stopPolling();
			}
		} 
		});
}

function updateConnectButton() {
    // Enable/disable button
    if (checkValidURL(targetURL)) {
        $('#trackBtn').removeClass('disabled');
        $('#trackBtn').prop('disabled', false);
    } else {
        $('#trackBtn').addClass('disabled');
        $('#trackBtn').prop('disabled', true);
    }
}

function checkValidURL(URL) {
    // mqtt url - format: mqtt://host[:port][/path]
    // More accurate regex for MQTT URLs
    const urlRegExp = /^mqtt[s]?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{2,256}(\.[a-z]{2,})?(:[0-9]{1,5})?(\/.*)?$/i;
    return urlRegExp.test(URL);
}

function showView(id) {

    // Code for all other keys
    ['track', 'settings']
        .filter(key => key !== id)
        .forEach(key => {
            $(`#${key}View`).removeClass('d-flex').addClass('d-none');
        });

    // Code for current key
    $(`#${id}Btn`).removeClass('nrf-light-blue').addClass('nrf-blue');
    $(`#${id}View`).removeClass('d-none').addClass('d-flex');

    // Explicit code
    if (id === 'settings') {
        targetURL = $('#target-url').val().trim();
        $('#target-url').focus();

        // Hide settings-button, as you are now in settings
        $("#settingsBtn").css("visibility", "hidden");

        // Remove all toasts, as they are now in the way
        $(".toast").remove();

        localStorage.setItem('targetUrl',  targetURL);
        stopPolling();	

    } else if (id === 'track' || id === 'connectToMap') {

        targetURL = localStorage.getItem('targetUrl');/* === "" ?
        "mqtt://californium.eclipseprojects.io/echo/cali.Ali.nRF9160" :
        localStorage.getItem('targetUrl');*/

        $("#deviceNameTitle").text(targetURL.split("/").pop());
        
        // Show settings-button
        $("#settingsBtn").css("visibility", "visible");

        clearMarkers();
        leafletMap.invalidateSize();
        initPolling();
    }
}

// Main function
$(document).ready(() => {
    $('#target-url').focus();

	// Set initial values 
	$('#target-url').val(targetURL);
	$("#deviceNameTitle").text(defaultTitle);
    updateConnectButton()
    
    document.getElementsByClassName('.view-btn')

	// Tab bar view selector buttons:
	$('.view-btn').click(({ target }) => {
		const id = target.id.replace('Btn', '');

        showView(id);
	});

    // Syntax is different because the elements appear after document load
    $("body").on("click", ".toastBtn", (({ target }) => {
        showView("settings");
    }));

    $("body").on("click", ".reconnectBtn", (({ target }) => {
        $(".toast").remove(); // Remove toasts, as they are updating
        if ($('#connectionBtn').attr('data-connection-status') === 'true') {
			stopPolling();
		} else {
			initPolling();
		}
    }));

	$('#connectionBtn').click( () => {
        $(".toast").remove(); // Remove toasts, as we are updating
		if ($('#connectionBtn').attr('data-connection-status') === 'true') {
			stopPolling();
		} else {
			initPolling();
		}
	});
	
	// Settings view, api key change:
	$('#target-url').on('input', () => {
		targetURL = $('#target-url').val().trim();
        localStorage.setItem('targetUrl', targetURL);
        leafletMap.invalidateSize();
        updateConnectButton()
	});
});