/* =====================================================================
   Talabat - SQL Server database (matches the hosted PostgreSQL version)
   Run in SQL Server Management Studio: open this file, press Execute (F5).
   Login: User ID + password (Users.password stores a hash on the hosted site;
   here the demo password is 'demo1234' in plain text for the class demo).
   Class diagram -> tables:
   User / Customer / Admin / DeliveryDriver -> Users + Customers, Admins, DeliveryDrivers
   Restaurant, Menu, MenuItem -> Restaurants, Menus, MenuItems
   Order, OrderItem -> Orders, OrderItems ("Order" is a SQL word)
   Payment, PromoCode, Review, Delivery -> Payments, PromoCodes, Reviews, Deliveries
   OrderStatus (enum) -> CHECK on Orders.status
   ===================================================================== */
IF DB_ID('TalabatDB') IS NULL CREATE DATABASE TalabatDB;
GO
USE TalabatDB;
GO
DROP TABLE IF EXISTS Reviews; DROP TABLE IF EXISTS Deliveries; DROP TABLE IF EXISTS Payments;
DROP TABLE IF EXISTS OrderItems; DROP TABLE IF EXISTS Orders; DROP TABLE IF EXISTS PromoCodes;
DROP TABLE IF EXISTS MenuItems; DROP TABLE IF EXISTS Menus; DROP TABLE IF EXISTS Restaurants;
DROP TABLE IF EXISTS DeliveryDrivers; DROP TABLE IF EXISTS Admins; DROP TABLE IF EXISTS Customers; DROP TABLE IF EXISTS Users;
GO
CREATE TABLE Users (
    userID    INT PRIMARY KEY,                 -- the ID used to log in
    name      NVARCHAR(100) NOT NULL,
    email     VARCHAR(100) NULL UNIQUE,
    password  VARCHAR(200) NOT NULL            -- hashed on the hosted site
);
CREATE TABLE Customers (userID INT PRIMARY KEY REFERENCES Users(userID), address NVARCHAR(200) NOT NULL, phone VARCHAR(20) NOT NULL);
CREATE TABLE Admins (userID INT PRIMARY KEY REFERENCES Users(userID), adminID INT NOT NULL UNIQUE);
CREATE TABLE DeliveryDrivers (
    userID       INT PRIMARY KEY REFERENCES Users(userID),
    driverID     INT NOT NULL UNIQUE,
    availability BIT NOT NULL DEFAULT 1,       -- 1 = available, 0 = busy
    phone        VARCHAR(20) NOT NULL,
    nationalID   VARCHAR(20) NOT NULL,
    vehicleType  VARCHAR(12) NOT NULL CHECK (vehicleType IN ('BICYCLE','MOTORBIKE','CAR')),
    approved     BIT NOT NULL DEFAULT 0        -- the admin approves a new driver
);
CREATE TABLE Restaurants (
    restaurantID INT PRIMARY KEY,
    name NVARCHAR(100) NOT NULL, nameAr NVARCHAR(100) NOT NULL,
    type NVARCHAR(40) NOT NULL,  typeAr NVARCHAR(40) NOT NULL,        -- Pizza, Supermarket, Pharmacy ...
    location NVARCHAR(150) NOT NULL, locationAr NVARCHAR(150) NOT NULL,
    deliveryFee DECIMAL(8,2) NOT NULL, image VARCHAR(40) NOT NULL,
    ownerID INT NULL REFERENCES Users(userID),                         -- the user who manages the restaurant
    approved BIT NOT NULL DEFAULT 1                                    -- new restaurants wait for the admin to approve them
);
CREATE TABLE Menus (menuID INT PRIMARY KEY, restaurantID INT NOT NULL REFERENCES Restaurants(restaurantID), lastUpdated   -- Restaurant 1 : 1..* Menu DATE NOT NULL);
CREATE TABLE MenuItems (
    itemID INT PRIMARY KEY, menuID INT NOT NULL REFERENCES Menus(menuID),
    name NVARCHAR(100) NOT NULL, nameAr NVARCHAR(100) NOT NULL,
    price DECIMAL(8,2) NOT NULL CHECK (price > 0), availability BIT NOT NULL DEFAULT 1
);
CREATE TABLE PromoCodes (code VARCHAR(20) PRIMARY KEY, discount DECIMAL(5,2) NOT NULL CHECK (discount BETWEEN 0 AND 100), expiryDate DATE NOT NULL);
CREATE TABLE Orders (
    orderID INT IDENTITY(1040,1) PRIMARY KEY,
    customerID INT NOT NULL REFERENCES Customers(userID),
    restaurantID INT NOT NULL REFERENCES Restaurants(restaurantID),
    promoCode VARCHAR(20) NULL REFERENCES PromoCodes(code),
    orderDate DATETIME NOT NULL DEFAULT GETDATE(),
    status VARCHAR(20) NOT NULL DEFAULT 'PLACED',
    total DECIMAL(10,2) NOT NULL DEFAULT 0,
    acceptedAt DATETIME NULL, preparingAt DATETIME NULL, readyAt DATETIME NULL,   -- times shown on the tracking page
    CONSTRAINT CK_Orders_status CHECK (status IN ('PLACED','CONFIRMED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED'))
);
CREATE TABLE OrderItems (
    orderID INT NOT NULL REFERENCES Orders(orderID), itemID INT NOT NULL REFERENCES MenuItems(itemID),
    quantity INT NOT NULL CHECK (quantity > 0), unitPrice DECIMAL(8,2) NOT NULL, PRIMARY KEY (orderID, itemID)
);
CREATE TABLE Payments (
    paymentID INT IDENTITY(1,1) PRIMARY KEY, orderID INT NOT NULL UNIQUE REFERENCES Orders(orderID),
    amount DECIMAL(10,2) NOT NULL,
    method VARCHAR(20) NOT NULL CHECK (method IN ('CARD','WALLET','CASH')),       -- CARD = Visa (demo)
    status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING','PAID','REFUNDED')),
    cardLast4 VARCHAR(4) NULL                                                      -- only the last 4 digits, never the full number or CVV
);
CREATE TABLE Deliveries (
    deliveryID INT IDENTITY(1,1) PRIMARY KEY, orderID INT NOT NULL UNIQUE REFERENCES Orders(orderID),   -- Order 1 : 0..1 Delivery
    driverID INT NULL REFERENCES DeliveryDrivers(userID), address NVARCHAR(200) NOT NULL,
    deliveryStatus VARCHAR(20) NOT NULL DEFAULT 'WAITING',   -- WAITING, READY, ACCEPTED, ON_THE_WAY, DELIVERED
    acceptedAt DATETIME NULL, pickedUpAt DATETIME NULL, deliveredAt DATETIME NULL
);
CREATE TABLE Reviews (
    reviewID INT IDENTITY(1,1) PRIMARY KEY, orderID INT NOT NULL UNIQUE REFERENCES Orders(orderID),
    customerID INT NOT NULL REFERENCES Customers(userID),
    rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5), comment NVARCHAR(300) NULL
);
GO
/* ============================ SAMPLE DATA ============================ */
INSERT INTO Users (userID, name, email, password) VALUES
(1,'Ahmed Magdy','ahmed@talabat.demo','demo1234'),(2,'Salma Youssef','salma@talabat.demo','demo1234'),
(3,'Omar Khaled','omar@talabat.demo','demo1234'),(4,'Nour Hassan','admin@talabat.demo','demo1234'),
(5,'Karim Fouad','karim@talabat.demo','demo1234'),(6,'Mostafa Adel','mostafa@talabat.demo','demo1234'),
(7,N'Pizza Hut Manager','pizzahut@talabat.demo','demo1234'),
(8,N'KFC Manager','kfc@talabat.demo','demo1234'),
(9,N'Zooba Manager','zooba@talabat.demo','demo1234'),
(10,N'Kazaz Manager','kazaz@talabat.demo','demo1234'),
(11,N'McDonald''s Manager','mcdonalds@talabat.demo','demo1234'),
(12,N'Carrefour Manager','carrefour@talabat.demo','demo1234'),
(13,N'Metro Market Manager','metro@talabat.demo','demo1234'),
(14,N'Seif Pharmacy Manager','seif@talabat.demo','demo1234'),
(15,N'El Ezaby Pharmacy Manager','ezaby@talabat.demo','demo1234');

INSERT INTO Customers VALUES (1,N'12 El Nasr Street, Nasr City, Cairo','01206969574'),(2,N'8 Road 9, Maadi, Cairo','01112223344'),(3,N'21 Gameat El Dowal, Mohandessin','01223334455');
INSERT INTO Admins VALUES (4,1);
INSERT INTO DeliveryDrivers VALUES (5,1,0,'01001112233','29801011234567','MOTORBIKE',1),(6,2,1,'01155667788','29905051234568','BICYCLE',1);

INSERT INTO Restaurants VALUES
(1,N'Pizza Hut',N'بيتزا هت',N'Pizza',N'بيتزا',N'Nasr City',N'مدينة نصر',20,'pizza',7),
(2,N'KFC',N'كنتاكي',N'Fried Chicken',N'دجاج مقلي',N'Heliopolis',N'مصر الجديدة',18,'chicken',8),
(3,N'Zooba',N'زوبا',N'Egyptian',N'مصري',N'Zamalek',N'الزمالك',15,'koshari',9),
(4,N'Kazaz',N'كزاز',N'Shawarma',N'شاورما',N'Nasr City',N'مدينة نصر',12,'shawarma',10),
(5,N'McDonald''s',N'ماكدونالدز',N'Burgers',N'برجر',N'Maadi',N'المعادي',18,'burger',11),
(6,N'Carrefour',N'كارفور',N'Supermarket',N'سوبر ماركت',N'City Stars, Nasr City',N'سيتي ستارز، مدينة نصر',25,'market',12),
(7,N'Metro Market',N'مترو ماركت',N'Hypermarket',N'هايبر ماركت',N'Maadi',N'المعادي',30,'market',13),
(8,N'Seif Pharmacy',N'صيدلية سيف',N'Pharmacy',N'صيدلية',N'Heliopolis',N'مصر الجديدة',15,'pharmacy',14),
(9,N'El Ezaby Pharmacy',N'صيدلية العزبي',N'Pharmacy',N'صيدلية',N'Mohandessin',N'المهندسين',15,'pharmacy',15);
INSERT INTO Menus VALUES (1,1,'2026-11-01'),(2,2,'2026-11-01'),(3,3,'2026-11-01'),(4,4,'2026-11-01'),(5,5,'2026-11-01'),(6,6,'2026-11-01'),(7,7,'2026-11-01'),(8,8,'2026-11-01'),(9,9,'2026-11-01');
INSERT INTO MenuItems VALUES
(1,1,N'Margherita Pizza',N'بيتزا مارجريتا',165,1),
(2,1,N'Pepperoni Pizza',N'بيتزا بيبروني',195,1),
(3,1,N'Chicken BBQ Pizza',N'بيتزا دجاج باربكيو',210,0),
(4,1,N'Cheesy Bites',N'تشيزي بايتس',95,1),
(5,1,N'Pepsi 1L',N'بيبسي 1 لتر',30,1),
(6,2,N'Original Recipe 2 pcs',N'قطعتين أوريجينال',145,1),
(7,2,N'Zinger Burger',N'زنجر برجر',125,1),
(8,2,N'French Fries',N'بطاطس مقلية',40,1),
(9,3,N'Koshari Bowl',N'طبق كشري',75,1),
(10,3,N'Hawawshi',N'حواوشي',110,1),
(11,4,N'Beef Shawarma Sandwich',N'ساندوتش شاورما لحم',85,1),
(12,4,N'Shawarma Plate',N'طبق شاورما',165,1),
(13,5,N'Big Mac Meal',N'وجبة بيج ماك',170,1),
(14,5,N'McChicken',N'ماك تشيكن',115,1),
(15,5,N'Chicken Nuggets 9 pcs',N'ناجتس دجاج 9 قطع',105,1),
(16,6,N'Fresh Milk 1L',N'لبن طازج 1 لتر',40,1),
(17,6,N'Eggs (30)',N'بيض (30 بيضة)',135,1),
(18,6,N'Rice 1 kg',N'أرز 1 كيلو',38,1),
(19,6,N'Bread Pack',N'عيش توست',30,1),
(20,7,N'Cooking Oil 1.5L',N'زيت طعام 1.5 لتر',95,1),
(21,7,N'Pasta 400 g',N'مكرونة 400 جم',14,1),
(22,7,N'Tea Bags (100)',N'شاي أكياس (100)',85,1),
(23,7,N'Cheese 500 g',N'جبنة 500 جم',90,1),
(24,8,N'Paracetamol 500 mg',N'باراسيتامول 500 مجم',25,1),
(25,8,N'Vitamin C',N'فيتامين سي',85,1),
(26,8,N'Hand Sanitizer',N'معقم يدين',40,1),
(27,9,N'Baby Diapers',N'حفاضات أطفال',180,1),
(28,9,N'Face Wash',N'غسول وجه',120,1),
(29,9,N'Bandages',N'بلاستر جروح',22,1);
INSERT INTO PromoCodes VALUES ('WELCOME15',15,'2027-12-31'),('SAVE10',10,'2027-06-30');
/* orders 1040 (cancelled), 1041 (delivered), 1042 (the story order, on the way) */
SET IDENTITY_INSERT Orders ON;
INSERT INTO Orders (orderID,customerID,restaurantID,promoCode,orderDate,status,total,acceptedAt,preparingAt,readyAt) VALUES
(1040,2,3,NULL,'2026-11-27 14:10','CANCELLED',90,NULL,NULL,NULL),
(1041,2,2,NULL,'2026-11-28 20:05','DELIVERED',183,'2026-11-28 20:07','2026-11-28 20:10','2026-11-28 20:25'),
(1042,1,1,'WELCOME15','2026-11-29 19:22','OUT_FOR_DELIVERY',241,'2026-11-29 19:24','2026-11-29 19:28','2026-11-29 19:41');
SET IDENTITY_INSERT Orders OFF;
INSERT INTO OrderItems VALUES (1040,9,1,75),(1041,7,1,125),(1041,8,1,40),(1042,1,1,165),(1042,4,1,95);
INSERT INTO Payments (orderID,amount,method,status,cardLast4) VALUES (1040,90,'CARD','REFUNDED','4242'),(1041,183,'CARD','PAID','4242'),(1042,241,'CARD','PAID','4242');
INSERT INTO Deliveries (orderID,driverID,address,deliveryStatus,acceptedAt,pickedUpAt,deliveredAt) VALUES
(1040,NULL,N'8 Road 9, Maadi, Cairo','WAITING',NULL,NULL,NULL),
(1041,6,N'8 Road 9, Maadi, Cairo','DELIVERED','2026-11-28 20:26','2026-11-28 20:30','2026-11-28 20:48'),
(1042,5,N'12 El Nasr Street, Nasr City, Cairo','ON_THE_WAY','2026-11-29 19:42','2026-11-29 19:44',NULL);
INSERT INTO Reviews (orderID,customerID,rating,comment) VALUES (1041,2,5,'Hot and fast');
GO
/* ====================== QUERIES FOR THE DEMO ====================== */
-- 1) Browse stores
SELECT restaurantID, name, type, location FROM Restaurants;
-- 2) Menu of Pizza Hut
SELECT mi.name, mi.price, mi.availability FROM MenuItems mi JOIN Menus m ON m.menuID=mi.menuID JOIN Restaurants r ON r.restaurantID=m.restaurantID WHERE r.name='Pizza Hut';
-- 3) Orders with customer and restaurant
SELECT o.orderID, u.name AS customer, r.name AS restaurant, o.status, o.total FROM Orders o JOIN Users u ON u.userID=o.customerID JOIN Restaurants r ON r.restaurantID=o.restaurantID ORDER BY o.orderID;
-- 4) Track order 1042 (status, driver, vehicle, payment)
SELECT o.orderID, o.status, d.deliveryStatus, drv.name AS driver, dd.vehicleType, p.method, p.status AS paymentStatus
FROM Orders o JOIN Deliveries d ON d.orderID=o.orderID LEFT JOIN Users drv ON drv.userID=d.driverID LEFT JOIN DeliveryDrivers dd ON dd.userID=d.driverID JOIN Payments p ON p.orderID=o.orderID WHERE o.orderID=1042;
-- 5) Admin report: orders and revenue per restaurant
SELECT r.name, COUNT(o.orderID) AS orders, SUM(o.total) AS revenue FROM Restaurants r LEFT JOIN Orders o ON o.restaurantID=r.restaurantID AND o.status<>'CANCELLED' GROUP BY r.name;
-- 6) Drivers with their details
SELECT u.userID, u.name, d.phone, d.nationalID, d.vehicleType, d.approved FROM DeliveryDrivers d JOIN Users u ON u.userID=d.userID;
GO
