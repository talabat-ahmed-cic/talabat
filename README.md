# Talabat (hosted version)

Simple Node.js website + PostgreSQL database. Customer site, and separate Restaurant, Driver and Admin portals, English and Arabic (add /ar before any address).

Files:
- server.js   all pages and actions (customer, restaurant, driver, admin)
- views.js    page layout and texts (English + Arabic)
- db.js       database connection
- schema.sql  the tables (PostgreSQL)
- seed.js     sample data (order 1042, Pizza Hut, driver Karim Fouad)
- auth.js     password hashing and login cookies
- talabat_database.sql   the same database for SQL Server (class demo)

Login = User ID + password. Demo password for every sample account: demo1234
(set ADMIN_PASSWORD on the host to protect the admin account).
Addresses: /login (customer), /restaurant/login, /driver/login, /admin/login.
Demo accounts: customer 1, restaurant 7 (Pizza Hut), driver 5, admin 4.
